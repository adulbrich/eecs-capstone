import { Check, Plus, Sparkles, Trash2, Upload, X } from "lucide-react";
import type * as React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { ExportCsvButton } from "#/components/export-csv-button";
import { useFilePicker } from "#/components/placement/file-picker-button";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { FieldError } from "#/components/ui/field";
import { Label } from "#/components/ui/label";
import { RadioGroup, RadioGroupItem } from "#/components/ui/radio-group";
import { Textarea } from "#/components/ui/textarea";
import type { CannedCommentMode, CannedComments } from "#/lib/canned-comments";
import {
  cannedCommentProblem,
  cannedCommentsCsv,
  MAX_CANNED_COMMENTS,
  MAX_CANNED_COMMENTS_FILE_BYTES,
  normalizeCannedComment,
  parseCannedCommentsCsv,
} from "#/lib/canned-comments";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import { errorMessage } from "#/lib/error-message";
import type { RubricPassChoice } from "#/lib/rubric-test";
import { rubricTestModelLabel } from "#/lib/rubric-test";
import { useAction } from "#/lib/use-action";
import { generateCannedComments } from "#/server/rubric-test";

/**
 * The comments on the page. A generated or loaded set is a draft until staff
 * accept it, and only an accepted set grades (#932); editing an accepted set
 * by hand keeps it accepted, since the edit is the review.
 */
export interface CannedDraft {
  accepted: boolean;
  comments: CannedComments;
}

/** Comments that are not blank, the ones a replace would lose. */
export function cannedCommentCount(draft: CannedDraft | null): number {
  return Object.values(draft?.comments ?? {})
    .flat()
    .filter((comment) => normalizeCannedComment(comment)).length;
}

const MODE_LABEL: Record<CannedCommentMode, string> = {
  mixed: "Canned comments, plus the grader's own words when none fits",
  "canned-only": "Canned comments only",
};

/**
 * Asks before an action replaces comments staff may have edited; with none to
 * lose, the button acts at once.
 */
function Replacing({
  action,
  busyLabel,
  count,
  onConfirm,
  render,
}: {
  action: string;
  busyLabel: string;
  count: number;
  onConfirm: () => void | Promise<void>;
  render: (onClick?: () => void) => React.ReactNode;
}) {
  if (count === 0) {
    return render(() => void onConfirm());
  }
  return (
    <ConfirmDialog
      busyLabel={busyLabel}
      confirmLabel={action}
      description={`This replaces your ${count} canned ${count === 1 ? "comment" : "comments"}. Export them as CSV first to keep them.`}
      onConfirm={onConfirm}
      title={`${action}?`}
    >
      {render()}
    </ConfirmDialog>
  );
}

export function CannedCommentsEditor({
  draft,
  grading,
  mode,
  onChange,
  onModeChange,
  rubric,
  rubricCsv,
}: {
  draft: CannedDraft | null;
  grading: RubricPassChoice;
  mode: CannedCommentMode;
  onChange: (draft: CannedDraft | null) => void;
  onModeChange: (mode: CannedCommentMode) => void;
  rubric: CanvasRubric;
  rubricCsv: string;
}) {
  const generation = useAction({ fallback: "Couldn't write comments." });
  const [loadError, setLoadError] = useState<string | null>(null);
  const modeId = useId();
  const count = cannedCommentCount(draft);
  // Generating with nothing to replace leaves the page live, so staff may
  // import, edit or pick another rubric before the model answers.
  const latest = useRef({ draft, rubric });
  useEffect(() => {
    latest.current = { draft, rubric };
  });

  async function generate() {
    const asked = { draft, rubric };
    const form = new FormData();
    form.set("rubric", rubricCsv);
    form.set("rubricName", rubric.name);
    form.set("model", grading.model);
    form.set("effort", grading.effort);
    const comments = await generateCannedComments({ data: form });
    // What staff did meanwhile wins: a set lands only on the comments and the
    // rubric it was written for, since its ids are positions in that rubric.
    if (
      latest.current.draft !== asked.draft ||
      latest.current.rubric !== asked.rubric
    ) {
      throw new Error(
        "Your comments changed while these were written, so they were not used. Generate again to replace them."
      );
    }
    onChange({ accepted: false, comments });
  }

  const picker = useFilePicker({
    accept: ".csv,text/csv",
    inputLabel: "Canned comments CSV file",
    onText: (text, fileName) => {
      setLoadError(null);
      if (
        new TextEncoder().encode(text).byteLength >
        MAX_CANNED_COMMENTS_FILE_BYTES
      ) {
        setLoadError(`${fileName} is too large for a comments file.`);
        return;
      }
      try {
        onChange({
          accepted: false,
          comments: parseCannedCommentsCsv(text, rubric),
        });
      } catch (error) {
        setLoadError(errorMessage(error, `Could not read ${fileName}.`));
      }
    },
  });

  function setComments(criterionId: string, comments: string[]) {
    onChange({
      accepted: draft?.accepted ?? true,
      comments: { ...draft?.comments, [criterionId]: comments },
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="max-w-prose">
          <p className="text-sm font-medium">Canned comments</p>
          <p className="text-muted-foreground text-xs">
            Optional. Short comments the grader picks from, so the same miss
            gets the same words on every PDF. Generating them is one model call
            that sends the rubric alone, no PDF.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Replacing
            action="Generate comments"
            busyLabel="Generating..."
            count={count}
            // With nothing to replace there is no dialog to hold the error,
            // so the page's own action does.
            onConfirm={
              count === 0 ? () => void generation.run(generate) : generate
            }
            render={(onClick) => (
              <Button
                disabled={generation.busy}
                onClick={onClick}
                size="sm"
                type="button"
                variant="outline"
              >
                <Sparkles aria-hidden="true" />
                {generation.busy
                  ? "Generating..."
                  : `Generate with ${rubricTestModelLabel(grading.model)}`}
              </Button>
            )}
          />
          <Replacing
            action="Import comments"
            busyLabel="Importing..."
            count={count}
            onConfirm={picker.open}
            render={(onClick) => (
              <Button
                onClick={onClick}
                size="sm"
                type="button"
                variant="outline"
              >
                <Upload aria-hidden="true" />
                Import CSV
              </Button>
            )}
          />
          {picker.input}
          {count > 0 && (
            <ExportCsvButton
              filename="canned-comments"
              load={() =>
                Promise.resolve(
                  cannedCommentsCsv(
                    rubric,
                    Object.fromEntries(
                      Object.entries(draft?.comments ?? {}).map(
                        ([id, comments]) => [
                          id,
                          comments.map(normalizeCannedComment).filter(Boolean),
                        ]
                      )
                    )
                  )
                )
              }
              size="sm"
            />
          )}
          {draft && (
            <Replacing
              action="Discard comments"
              busyLabel="Discarding..."
              count={count}
              onConfirm={() => onChange(null)}
              render={(onClick) => (
                <Button
                  onClick={onClick}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <X aria-hidden="true" />
                  Discard
                </Button>
              )}
            />
          )}
        </div>
      </div>
      <FieldError message={generation.error ?? loadError ?? picker.error} />

      {draft && (
        <>
          {draft.accepted ? (
            <p className="text-muted-foreground text-sm">
              Used when you grade. Leaving the page discards them, so export
              them to keep a copy.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                style={{
                  backgroundColor: "var(--status-warning-bg)",
                  color: "var(--status-warning)",
                }}
                variant="status"
              >
                Draft, not used yet
              </Badge>
              <p className="text-sm">Review the comments, then use them.</p>
              <Button
                onClick={() => onChange({ ...draft, accepted: true })}
                size="sm"
                type="button"
              >
                <Check aria-hidden="true" />
                Use these comments
              </Button>
            </div>
          )}

          <ul className="divide-y rounded-md border">
            {rubric.criteria.map((criterion) => {
              const comments = draft.comments[criterion.id] ?? [];
              return (
                <li className="px-3 py-2" key={criterion.id}>
                  <p className="text-sm font-medium">
                    {criterion.name}
                    <span className="text-muted-foreground font-normal">
                      {" "}
                      {comments.length} of {MAX_CANNED_COMMENTS}
                    </span>
                  </p>
                  {comments.map((comment, i) => {
                    const problem = cannedCommentProblem(
                      comment,
                      comments.slice(0, i)
                    );
                    return (
                      // Rows are positions in an editable list: an index
                      // key keeps each input's focus while its text changes.
                      // biome-ignore lint/suspicious/noArrayIndexKey: see above
                      <div className="mt-1.5" key={i}>
                        {/* A textarea that grows, so a comment staff review
                            is never cut off at 375 or past its first line. */}
                        <div className="flex items-start gap-1">
                          <Textarea
                            aria-invalid={problem !== null}
                            aria-label={`${criterion.name}, comment ${i + 1}`}
                            className="min-h-0"
                            onChange={(event) =>
                              setComments(
                                criterion.id,
                                comments.map((other, j) =>
                                  j === i ? event.target.value : other
                                )
                              )
                            }
                            value={comment}
                          />
                          <Button
                            aria-label={`Delete ${criterion.name} comment ${i + 1}`}
                            onClick={() =>
                              setComments(
                                criterion.id,
                                comments.filter((_, j) => j !== i)
                              )
                            }
                            size="icon"
                            type="button"
                            variant="ghost"
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                        </div>
                        <FieldError message={problem} />
                      </div>
                    );
                  })}
                  {comments.length < MAX_CANNED_COMMENTS && (
                    <Button
                      className="mt-1"
                      onClick={() =>
                        setComments(criterion.id, [...comments, ""])
                      }
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      <Plus aria-hidden="true" />
                      Add comment
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>

          <fieldset>
            <legend className="text-sm font-medium" id={`${modeId}-legend`}>
              When no canned comment fits
            </legend>
            <RadioGroup
              aria-labelledby={`${modeId}-legend`}
              className="mt-1 gap-1"
              onValueChange={(value) =>
                onModeChange(value as CannedCommentMode)
              }
              value={mode}
            >
              {(["mixed", "canned-only"] as const).map((option) => (
                <Label className="min-h-7 font-normal" key={option}>
                  <RadioGroupItem value={option} />
                  {MODE_LABEL[option]}
                </Label>
              ))}
            </RadioGroup>
            <p className="text-muted-foreground mt-1 text-xs">
              A criterion with no comments always gets the grader's own words.
            </p>
          </fieldset>
        </>
      )}
    </div>
  );
}
