// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const grade = vi.fn();
const review = vi.fn();
vi.mock("#/server/rubric-test", () => ({
  gradeRubricSubmission: (args: { data: FormData }) => grade(args.data),
  reviewRubricGrade: (args: { data: FormData }) => review(args.data),
}));

import type { RunConfig } from "#/components/rubric-test/use-rubric-test-run";
import {
  EDGE_FAILURE,
  EDGE_TIMEOUT,
  useRubricTestRun,
} from "#/components/rubric-test/use-rubric-test-run";
import type { RubricPassResult } from "#/lib/rubric-test";

afterEach(() => {
  cleanup();
  grade.mockReset();
  review.mockReset();
});

const CONFIG: RunConfig = {
  canned: null,
  grading: { model: "openai.gpt-6.2-sol", effort: "medium" },
  review: { model: "openai.gpt-6.1-terra", effort: "low" },
  rubricCsv: "csv text",
  rubric: {
    name: "Lab 3",
    pointsPossible: 5,
    criteria: [
      {
        id: "c1",
        name: "Method",
        description: "",
        useRange: false,
        maxPoints: 5,
        ratings: [{ name: "Full", description: "", points: 5 }],
      },
    ],
  },
};

const FIRST: RubricPassResult = {
  model: "openai.gpt-6.2-sol",
  effort: "medium",
  total: 5,
  scores: [{ criterionId: "c1", points: 5, canned: [], comment: "Fine." }],
};
const REVIEWED: RubricPassResult = {
  ...FIRST,
  model: "openai.gpt-6.1-terra",
  effort: "low",
};

function pdf(name: string) {
  return new File(["%PDF-"], name, { type: "application/pdf" });
}

describe("useRubricTestRun", () => {
  it("grades then reviews each PDF, each pass on its own model and effort", async () => {
    grade.mockResolvedValue(FIRST);
    review.mockResolvedValue(REVIEWED);
    const { result } = renderHook(() => useRubricTestRun());
    await act(() => result.current.start(CONFIG, [pdf("a.pdf")]));
    expect(result.current.run?.items[0]?.status).toEqual({
      phase: "done",
      first: FIRST,
      reviewed: REVIEWED,
    });
    const gradeForm = grade.mock.calls[0]?.[0] as FormData;
    expect(gradeForm.get("rubric")).toBe("csv text");
    expect(gradeForm.get("rubricName")).toBe("Lab 3");
    expect(gradeForm.get("model")).toBe("openai.gpt-6.2-sol");
    expect(gradeForm.get("effort")).toBe("medium");
    const reviewForm = review.mock.calls[0]?.[0] as FormData;
    expect(reviewForm.get("model")).toBe("openai.gpt-6.1-terra");
    expect(reviewForm.get("effort")).toBe("low");
    expect(JSON.parse(String(reviewForm.get("firstPass")))).toEqual(
      FIRST.scores
    );
    expect(result.current.running).toBe(false);
  });

  it("keeps the first pass when the review fails, and a retry reruns the review only", async () => {
    grade.mockResolvedValue(FIRST);
    review.mockRejectedValueOnce(new Error("Couldn't grade this submission."));
    const { result } = renderHook(() => useRubricTestRun());
    await act(() => result.current.start(CONFIG, [pdf("a.pdf")]));
    const failed = result.current.run?.items[0];
    expect(failed?.status).toEqual({
      phase: "failed",
      error: "Couldn't grade this submission.",
      first: FIRST,
    });

    review.mockResolvedValueOnce(REVIEWED);
    act(() => {
      if (failed) {
        result.current.retry(failed);
      }
    });
    await waitFor(() =>
      expect(result.current.run?.items[0]?.status.phase).toBe("done")
    );
    expect(grade).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledTimes(2);
  });

  it("stops taking PDFs off the queue once the page unmounts", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    grade.mockImplementation(async () => {
      await gate;
      return FIRST;
    });
    review.mockResolvedValue(REVIEWED);
    const { result, unmount } = renderHook(() => useRubricTestRun());
    let finished: Promise<void> = Promise.resolve();
    act(() => {
      finished = result.current.start(
        CONFIG,
        ["a", "b", "c", "d", "e"].map((name) => pdf(`${name}.pdf`))
      );
    });
    await waitFor(() => expect(grade).toHaveBeenCalledTimes(3));
    unmount();
    release?.();
    await finished;
    expect(grade).toHaveBeenCalledTimes(3);
    expect(review).not.toHaveBeenCalled();
  });

  it("holds at most three PDFs in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    grade.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return FIRST;
    });
    review.mockResolvedValue(REVIEWED);
    const { result } = renderHook(() => useRubricTestRun());
    await act(() =>
      result.current.start(
        CONFIG,
        ["a", "b", "c", "d", "e"].map((name) => pdf(`${name}.pdf`))
      )
    );
    expect(peak).toBe(3);
    expect(
      result.current.run?.items.every((item) => item.status.phase === "done")
    ).toBe(true);
  });

  it("retries every failed PDF from where it stopped, three at a time", async () => {
    const names = ["a", "b", "c", "d", "e"];
    // a and b fail grading, c to e fail review; then everything succeeds.
    grade.mockImplementation((form: FormData) => {
      const name = (form.get("submission") as File).name;
      return ["a.pdf", "b.pdf"].includes(name)
        ? Promise.reject(new Error("Couldn't grade this submission."))
        : Promise.resolve(FIRST);
    });
    review.mockRejectedValue(new Error("Couldn't grade this submission."));
    const { result } = renderHook(() => useRubricTestRun());
    await act(() =>
      result.current.start(
        CONFIG,
        names.map((name) => pdf(`${name}.pdf`))
      )
    );
    expect(result.current.failedCount).toBe(5);
    expect(grade).toHaveBeenCalledTimes(5);

    let inFlight = 0;
    let peak = 0;
    const slow = async <T,>(value: T) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return value;
    };
    grade.mockImplementation(() => slow(FIRST));
    review.mockImplementation(() => slow(REVIEWED));
    await act(() => result.current.retryFailed());

    expect(result.current.failedCount).toBe(0);
    expect(
      result.current.run?.items.every((item) => item.status.phase === "done")
    ).toBe(true);
    // Only a and b are graded again; c to e go straight to review.
    expect(grade).toHaveBeenCalledTimes(7);
    expect(review).toHaveBeenCalledTimes(8);
    expect(peak).toBe(3);
  });

  it.each([
    [
      "CloudFront's 30 s cut",
      "<html><h1>504 Gateway Timeout ERROR</h1></html>",
      EDGE_TIMEOUT,
    ],
    [
      "a load balancer 502",
      "<html><title>502 Bad Gateway</title></html>",
      EDGE_FAILURE,
    ],
  ])("reports %s as a plain sentence", async (_, body, error) => {
    grade.mockRejectedValue(new Error(body));
    const { result } = renderHook(() => useRubricTestRun());
    await act(() => result.current.start(CONFIG, [pdf("a.pdf")]));
    expect(result.current.run?.items[0]?.status).toEqual({
      phase: "failed",
      error,
      first: undefined,
    });
  });

  it("keeps a retried review's first pass on show while it waits", async () => {
    grade.mockResolvedValue(FIRST);
    review.mockRejectedValue(new Error("Couldn't grade this submission."));
    const { result } = renderHook(() => useRubricTestRun());
    await act(() =>
      result.current.start(
        CONFIG,
        ["a", "b", "c", "d"].map((name) => pdf(`${name}.pdf`))
      )
    );
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    review.mockImplementation(async () => {
      await gate;
      return REVIEWED;
    });
    let finished: Promise<void> = Promise.resolve();
    act(() => {
      finished = result.current.retryFailed();
    });
    await waitFor(() => expect(review).toHaveBeenCalledTimes(7));
    expect(result.current.run?.items[3]?.status).toEqual({
      phase: "queued",
      first: FIRST,
    });
    release?.();
    await act(() => finished);
    expect(result.current.failedCount).toBe(0);
  });
});
