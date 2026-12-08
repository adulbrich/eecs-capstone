import { useCallback, useEffect, useRef, useState } from "react";
import type { CannedCommentSet } from "#/lib/canned-comments";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import { errorMessage } from "#/lib/error-message";
import type {
  RubricPassChoice,
  RubricPassResult,
  SubmissionStatus,
} from "#/lib/rubric-test";
import { gradeRubricSubmission, reviewRubricGrade } from "#/server/rubric-test";

/**
 * What a run was started with. Kept with the run rather than read from the
 * form, so changing the rubric, the canned comments, a model or an effort
 * after a run neither relabels its results nor sends a retry against a rubric
 * or a set its first pass never saw.
 */
export interface RunConfig {
  canned: CannedCommentSet | null;
  grading: RubricPassChoice;
  review: RubricPassChoice;
  rubric: CanvasRubric;
  rubricCsv: string;
}

export interface RunItem {
  file: File;
  id: string;
  status: SubmissionStatus;
}

interface Job {
  /** The first pass to review, when grading already succeeded. */
  first?: RubricPassResult | undefined;
  item: RunItem;
}

export interface Run {
  config: RunConfig;
  items: RunItem[];
}

/**
 * Three PDFs in flight at once. Each request is one model call, so the
 * concurrency bounds open requests and Bedrock calls together, and a run of
 * twenty takes about seven rounds rather than twenty.
 */
const CONCURRENCY = 3;

export const EDGE_TIMEOUT =
  "The server did not answer within 30 seconds. Retry, or grade again at a lower effort.";
export const EDGE_FAILURE =
  "The server failed before it answered. Retry in a moment.";

const GATEWAY_TIMEOUT = /\b504\b/u;

/**
 * An error page from CloudFront or the load balancer, which the server
 * function client throws as the message, so the card would show raw markup.
 * A 504 is CloudFront's 30 s cut; a 502 or 503 is a task going away, which
 * a lower effort does not help.
 */
function passError(error: unknown): string {
  const message = errorMessage(error, "Couldn't grade this submission.");
  if (!message.trimStart().startsWith("<")) {
    return message;
  }
  return GATEWAY_TIMEOUT.test(message) ? EDGE_TIMEOUT : EDGE_FAILURE;
}

function formFor(
  config: RunConfig,
  choice: RubricPassChoice,
  file: File
): FormData {
  const form = new FormData();
  form.set("rubric", config.rubricCsv);
  form.set("rubricName", config.rubric.name);
  form.set("model", choice.model);
  form.set("effort", choice.effort);
  form.set("submission", file);
  if (config.canned) {
    form.set("cannedComments", JSON.stringify(config.canned));
  }
  return form;
}

export function useRubricTestRun() {
  const [run, setRun] = useState<Run | null>(null);
  // Read by the double-click guard synchronously, as `ExportCsvButton` does:
  // two clicks in one tick would both see a stale `run`.
  const runningRef = useRef<boolean>(false);
  // Every PDF is two paid calls, and leaving the page discards the results,
  // so an unmount stops the queue. Calls already sent finish on their own.
  const mountedRef = useRef<boolean>(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const update = useCallback((id: string, status: SubmissionStatus) => {
    // An id belongs to one run, so a late answer from a replaced run matches
    // nothing here and is dropped.
    setRun((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item) =>
              item.id === id ? { ...item, status } : item
            ),
          }
        : current
    );
  }, []);

  const process = useCallback(
    async (config: RunConfig, item: RunItem, from?: RubricPassResult) => {
      let first = from;
      try {
        if (!first) {
          update(item.id, { phase: "grading" });
          first = await gradeRubricSubmission({
            data: formFor(config, config.grading, item.file),
          });
        }
        if (!mountedRef.current) {
          return;
        }
        update(item.id, { phase: "reviewing", first });
        const form = formFor(config, config.review, item.file);
        form.set("firstPass", JSON.stringify(first.scores));
        const reviewed = await reviewRubricGrade({ data: form });
        update(item.id, { phase: "done", first, reviewed });
      } catch (error) {
        update(item.id, {
          phase: "failed",
          error: passError(error),
          first,
        });
      }
    },
    [update]
  );

  /**
   * Works through `jobs` three at a time. A job with a first pass runs the
   * review alone. Every entry point goes through here, so a retry of twenty
   * failures holds to the same concurrency as the run that failed them.
   */
  const drain = useCallback(
    async (config: RunConfig, jobs: Job[]) => {
      runningRef.current = true;
      const queue = [...jobs];
      const worker = async () => {
        for (
          let job = queue.shift();
          job && mountedRef.current;
          job = queue.shift()
        ) {
          await process(config, job.item, job.first);
        }
      };
      try {
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      } finally {
        runningRef.current = false;
      }
    },
    [process]
  );

  const start = useCallback(
    async (config: RunConfig, files: File[]) => {
      if (runningRef.current) {
        return;
      }
      const items = files.map((file) => ({
        file,
        id: crypto.randomUUID(),
        status: { phase: "queued" } as const,
      }));
      setRun({ config, items });
      await drain(
        config,
        items.map((item) => ({ item }))
      );
    },
    [drain]
  );

  /**
   * Failed PDFs again, each from where it stopped: the review alone when its
   * first pass came back. They show as queued, first pass included, until a
   * worker reaches them.
   */
  const retryItems = useCallback(
    async (items: RunItem[]) => {
      if (!run || runningRef.current) {
        return;
      }
      const jobs = items.flatMap((item) =>
        item.status.phase === "failed"
          ? [{ item, first: item.status.first }]
          : []
      );
      if (jobs.length === 0) {
        return;
      }
      for (const { item, first } of jobs) {
        update(item.id, { phase: "queued", first });
      }
      await drain(run.config, jobs);
    },
    [drain, run, update]
  );

  const retry = useCallback(
    (item: RunItem) => retryItems([item]),
    [retryItems]
  );

  const retryFailed = useCallback(
    () => retryItems(run?.items ?? []),
    [retryItems, run]
  );

  const running =
    run?.items.some((item) =>
      ["queued", "grading", "reviewing"].includes(item.status.phase)
    ) ?? false;

  const failedCount =
    run?.items.filter((item) => item.status.phase === "failed").length ?? 0;

  return { failedCount, retry, retryFailed, run, running, start };
}
