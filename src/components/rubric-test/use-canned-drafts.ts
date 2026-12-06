import { useState } from "react";
import type { CannedCommentMode } from "#/lib/canned-comments";
import { normalizeCannedComment } from "#/lib/canned-comments";
import type { CannedDraft } from "./canned-comments-editor";
import { cannedCommentCount } from "./canned-comments-editor";

/**
 * The canned comments of each rubric in the chosen file, keyed by rubric
 * name, so switching between the rubrics of one file keeps each one's
 * comments. Comment ids are positions in a rubric, so `clear` drops them all
 * when another file is chosen.
 */
export function useCannedDrafts(rubricName: string | null) {
  const [drafts, setDrafts] = useState<Record<string, CannedDraft>>({});
  const [mode, setMode] = useState<CannedCommentMode>("mixed");
  const draft = (rubricName && drafts[rubricName]) || null;

  // From the latest drafts, not this render's: a generated set lands after
  // an await, and must not undo another rubric's edits made meanwhile.
  function setDraft(next: CannedDraft | null) {
    if (!rubricName) {
      return;
    }
    const name = rubricName;
    setDrafts((current) => {
      const { [name]: _, ...others } = current;
      return next ? { ...others, [name]: next } : others;
    });
  }

  /**
   * The handler that adds a result's own words to the chosen rubric's set,
   * or null when the set already has them.
   */
  function adder(criterionId: string, text: string) {
    const comment = normalizeCannedComment(text);
    const comments = draft?.comments[criterionId] ?? [];
    if (comments.map(normalizeCannedComment).includes(comment)) {
      return null;
    }
    return () =>
      setDraft({
        accepted: draft?.accepted ?? true,
        comments: { ...draft?.comments, [criterionId]: [...comments, comment] },
      });
  }

  return {
    adder,
    clear: () => setDrafts({}),
    draft,
    mode,
    /** Every rubric's comments, which choosing another file discards. */
    savedCount: Object.values(drafts).reduce(
      (sum, each) => sum + cannedCommentCount(each),
      0
    ),
    setDraft,
    setMode,
  };
}
