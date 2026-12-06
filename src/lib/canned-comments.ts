import Papa from "papaparse";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import type { CsvColumn } from "#/lib/csv";
import { toCsv, unguardCell } from "#/lib/csv";

/**
 * Canned comments for the rubric test (#932): short comments, each naming one
 * miss on one criterion, that staff review before grading and the grader then
 * picks instead of writing its own. Client-safe: the page edits, saves and
 * loads a set, and the server checks the set each pass sends with the same
 * functions.
 */

/** Each criterion id's canned comments, in the order staff gave them. */
export type CannedComments = Record<string, string[]>;

/**
 * `mixed` lets the grader add its own words when no canned comment names a
 * miss; `canned-only` does not.
 */
export const CANNED_COMMENT_MODES = ["mixed", "canned-only"] as const;
export type CannedCommentMode = (typeof CANNED_COMMENT_MODES)[number];

export interface CannedCommentSet {
  comments: CannedComments;
  mode: CannedCommentMode;
}

/**
 * The comments on the page. A generated or loaded set is a draft until staff
 * accept it, and only an accepted set grades; editing an accepted set by hand
 * keeps it accepted, since the edit is the review.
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

/**
 * Per criterion. Each comment is one enum value of the score tool, and strict
 * mode allows 1,000 enum values in a schema: 40 criteria with 12 rating points
 * and 8 comments each come to 800.
 */
export const MAX_CANNED_COMMENTS = 8;
/** About 35 words; the generator is asked for 20. */
export const MAX_CANNED_COMMENT_LENGTH = 200;
/** What Generate asks for, leaving staff room to add their own. */
export const GENERATED_CANNED_COMMENTS = 6;
/**
 * Room for 40 criteria of 8 comments of 200 characters in any script, at
 * three bytes a character, with a long criterion name on every row.
 */
export const MAX_CANNED_COMMENTS_FILE_BYTES = 1024 * 1024;

/**
 * Runs of whitespace become one space, so a pasted line break or a doubled
 * space never makes two comments that read the same.
 */
export function normalizeCannedComment(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/**
 * `c3-2` is the second comment of criterion `c3`. Positional, like the
 * criterion ids, so an id names a comment only within the set it came from.
 */
export function cannedCommentId(criterionId: string, index: number): string {
  return `${criterionId}-${index + 1}`;
}

/** A criterion's comment ids in the set's order, as the score tool lists them. */
export function cannedCommentIds(
  criterionId: string,
  comments: string[]
): string[] {
  return comments.map((_, i) => cannedCommentId(criterionId, i));
}

/** What is wrong with one comment among its criterion's, or null. */
export function cannedCommentProblem(
  text: string,
  earlier: string[]
): string | null {
  const comment = normalizeCannedComment(text);
  if (comment.length > MAX_CANNED_COMMENT_LENGTH) {
    return `Keep it under ${MAX_CANNED_COMMENT_LENGTH} characters.`;
  }
  if (comment && earlier.map(normalizeCannedComment).includes(comment)) {
    return "This comment is listed twice.";
  }
  return null;
}

/**
 * The set as the grader gets it: each comment normalized, blank ones dropped,
 * and criteria left with none dropped. Null when no criterion has a comment,
 * so an empty set grades exactly as no set does. Throws, naming the
 * criterion, on an id the rubric lacks, a comment over the length cap, a
 * comment given twice or more comments than the cap.
 */
export function cleanCannedComments(
  rubric: CanvasRubric,
  comments: CannedComments
): CannedComments | null {
  const names = new Map(
    rubric.criteria.map((criterion) => [criterion.id, criterion.name])
  );
  const unknown = Object.keys(comments).find((id) => !names.has(id));
  if (unknown !== undefined) {
    throw new Error("The comments do not match this rubric.");
  }
  const cleaned: CannedComments = {};
  for (const criterion of rubric.criteria) {
    const kept: string[] = [];
    for (const text of comments[criterion.id] ?? []) {
      const problem = cannedCommentProblem(text, kept);
      if (problem) {
        throw new Error(`${criterion.name}: ${problem}`);
      }
      const comment = normalizeCannedComment(text);
      if (comment) {
        kept.push(comment);
      }
    }
    if (kept.length > MAX_CANNED_COMMENTS) {
      throw new Error(
        `${criterion.name} has ${kept.length} comments; the most a criterion takes is ${MAX_CANNED_COMMENTS}.`
      );
    }
    if (kept.length > 0) {
      cleaned[criterion.id] = kept;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

/**
 * The comments on the page as a grade request sends them. A draft is not
 * sent: staff accept a generated or loaded set before it grades anything.
 */
export function cannedCommentsToSend(
  rubric: CanvasRubric,
  draft: CannedDraft | null,
  mode: CannedCommentMode
): { error: string } | { set: CannedCommentSet | null } {
  if (!draft) {
    return { set: null };
  }
  let comments: CannedComments | null;
  try {
    comments = cleanCannedComments(rubric, draft.comments);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  if (!comments) {
    return { set: null };
  }
  if (!draft.accepted) {
    return {
      error:
        "Review the draft comments, then use them or discard them before grading.",
    };
  }
  return { set: { comments, mode } };
}

interface CsvRow {
  comment: string;
  criterion: string;
}

const CSV_COLUMNS: CsvColumn<CsvRow>[] = [
  { header: "Criterion", value: (row) => row.criterion },
  { header: "Comment", value: (row) => row.comment },
];

/**
 * One row per comment, in rubric order, for staff to keep or edit. Blank and
 * repeated comments are left out, so a draft exported mid-edit loads back. A
 * comment over the length cap is kept, as staff wrote it: the editor flags it
 * before Export, and Import names it.
 */
export function cannedCommentsCsv(
  rubric: CanvasRubric,
  comments: CannedComments
): string {
  const rows = rubric.criteria.flatMap((criterion) => {
    const kept = new Set(
      (comments[criterion.id] ?? []).map(normalizeCannedComment)
    );
    kept.delete("");
    return [...kept].map((comment) => ({ criterion: criterion.name, comment }));
  });
  return toCsv(CSV_COLUMNS, rows);
}

const BOM = /^\u{FEFF}/u;

/**
 * A saved set, matched to the rubric by criterion name so it survives Canvas
 * reordering the criteria. Throws with a message for staff on a file that is
 * not one, a name the rubric lacks or shares between two criteria, and
 * whatever `cleanCannedComments` refuses.
 */
export function parseCannedCommentsCsv(
  text: string,
  rubric: CanvasRubric
): CannedComments {
  const parsed = Papa.parse<string[]>(text.replace(BOM, ""), {
    delimiter: ",",
    skipEmptyLines: "greedy",
  });
  if (parsed.errors.some((error) => error.type === "Quotes")) {
    throw new Error(
      "The comments file has a quote out of place, or one that never closes."
    );
  }
  const [header, ...rows] = parsed.data;
  const names = (header ?? []).map((name) => name.trim().toLowerCase());
  const criterionColumn = names.indexOf("criterion");
  const commentColumn = names.indexOf("comment");
  if (criterionColumn === -1 || commentColumn === -1) {
    throw new Error(
      "This is not a comments file. Its first row should be Criterion, Comment."
    );
  }
  const ids = new Map<string, string | null>();
  for (const criterion of rubric.criteria) {
    ids.set(criterion.name, ids.has(criterion.name) ? null : criterion.id);
  }
  const comments: CannedComments = {};
  // Named, not numbered: Papa skips blank lines, so a count of rows read
  // would not match the row a spreadsheet shows.
  for (const row of rows) {
    const name = unguardCell((row[criterionColumn] ?? "").trim()).trim();
    const id = ids.get(name);
    if (id === undefined) {
      throw new Error(`"${name}" is not a criterion of "${rubric.name}".`);
    }
    if (id === null) {
      throw new Error(
        `Two criteria of "${rubric.name}" are named "${name}", so the file cannot say which one a comment is for.`
      );
    }
    comments[id] = [
      ...(comments[id] ?? []),
      unguardCell(row[commentColumn] ?? ""),
    ];
  }
  const cleaned = cleanCannedComments(rubric, comments);
  if (!cleaned) {
    throw new Error("The comments file has no comments.");
  }
  return cleaned;
}
