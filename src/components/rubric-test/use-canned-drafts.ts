import { useState } from "react";
import type { CannedCommentMode, CannedDraft } from "#/lib/canned-comments";
import {
  cannedCommentCount,
  MAX_CANNED_COMMENTS,
  normalizeCannedComment,
} from "#/lib/canned-comments";

/**
 * The canned comments of each rubric in the chosen file, keyed by rubric
 * name, so switching between the rubrics of one file keeps each one's
 * comments. Comment ids are positions in a rubric, so `clear` drops them all
 * when another file is chosen. A Map, not an object: a rubric may be named
 * "constructor".
 */
export function useCannedDrafts(rubricName: string | null) {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, CannedDraft>>(
    () => new Map()
  );
  const [mode, setMode] = useState<CannedCommentMode>("mixed");
  const draft = (rubricName && drafts.get(rubricName)) || null;

  // From the latest drafts, not this render's: a generated set lands after
  // an await, and must not undo another rubric's edits made meanwhile.
  function setDraft(next: CannedDraft | null) {
    if (!rubricName) {
      return;
    }
    const name = rubricName;
    setDrafts((current) => {
      const updated = new Map(current);
      if (next) {
        updated.set(name, next);
      } else {
        updated.delete(name);
      }
      return updated;
    });
  }

  /**
   * The handler that adds a result's own words to the chosen rubric's set,
   * or null when the set already has them or the criterion is full.
   */
  function adder(criterionId: string, text: string) {
    const comment = normalizeCannedComment(text);
    const comments = draft?.comments[criterionId] ?? [];
    if (
      comments.length >= MAX_CANNED_COMMENTS ||
      comments.map(normalizeCannedComment).includes(comment)
    ) {
      return null;
    }
    return () =>
      setDraft({
        accepted: draft?.accepted ?? true,
        comments: { ...draft?.comments, [criterionId]: [...comments, comment] },
      });
  }

  let savedCount = 0;
  for (const each of drafts.values()) {
    savedCount += cannedCommentCount(each);
  }

  return {
    adder,
    clear: () => setDrafts(new Map()),
    draft,
    mode,
    /** Every rubric's comments, which choosing another file discards. */
    savedCount,
    setDraft,
    setMode,
  };
}
