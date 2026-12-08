/**
 * What the rubric test page and its two server functions share: the models
 * and efforts a staff member may pick for each pass, the recommended choices,
 * the upload bounds and the result shapes. Client-safe; the prompts live in
 * `rubric-test-core.ts`.
 */

import type { CanvasRubric } from "#/lib/canvas-rubric";
import type { CsvColumn } from "#/lib/csv";
import { toCsv } from "#/lib/csv";

/**
 * Mantle's `reasoning.effort` values, cheapest first. A contract test holds
 * this list to `MANTLE_REASONING_EFFORTS`, which is server-only.
 */
export const RUBRIC_TEST_EFFORTS = [
  { id: "none", label: "None" },
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra high" },
  { id: "max", label: "Max" },
] as const;

export type RubricTestEffort = (typeof RUBRIC_TEST_EFFORTS)[number]["id"];

export const RUBRIC_TEST_EFFORT_IDS = RUBRIC_TEST_EFFORTS.map(
  (effort) => effort.id
) as [RubricTestEffort, ...RubricTestEffort[]];

/**
 * Medium at most. CloudFront ends a request at 30 s, and on staff's sample
 * PDFs on 2026-12-08 GPT-6.2 Sol took 37 s and 57 s at high and over 60 s at
 * extra high: each was cut and still billed. Mantle itself takes every effort.
 */
const UP_TO_MEDIUM = ["none", "low", "medium"] as const;
const LOW_TO_MEDIUM = ["low", "medium"] as const;

/**
 * The models either pass may run on, as Bedrock Mantle names them, with the
 * efforts each is offered (probed 2026-12-05: 6.2 Sol and Astra refuse
 * `none`).
 * Every one is served under `/openai/v1` in us-east-1, the region the app's
 * other Mantle calls already use. There is no GPT-6.2 Luna or Terra, so each
 * tier's newest model is offered.
 */
export const RUBRIC_TEST_MODELS = [
  { id: "openai.gpt-6-luna", label: "GPT-6 Luna", efforts: UP_TO_MEDIUM },
  {
    id: "openai.gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    efforts: UP_TO_MEDIUM,
  },
  { id: "openai.gpt-6.2-sol", label: "GPT-6.2 Sol", efforts: LOW_TO_MEDIUM },
  {
    id: "openai.gpt-6.2-astra",
    label: "GPT-6.2 Astra",
    efforts: LOW_TO_MEDIUM,
  },
] as const;

export type RubricTestModel = (typeof RUBRIC_TEST_MODELS)[number]["id"];

export const RUBRIC_TEST_MODEL_IDS = RUBRIC_TEST_MODELS.map(
  (model) => model.id
) as [RubricTestModel, ...RubricTestModel[]];

/** What one pass runs on. */
export interface RubricPassChoice {
  effort: RubricTestEffort;
  model: RubricTestModel;
}

/**
 * The page's defaults, labelled as recommended. Medium is the effort the live
 * run on 2026-12-05 used: Sol graded and Luna reviewed a 3-page PDF in under
 * 4 s each, which leaves room under the 30 s limit for a longer PDF. Luna
 * reviews because it is the model the review was asked for.
 */
export const RECOMMENDED_GRADING: RubricPassChoice = {
  model: "openai.gpt-6.2-sol",
  effort: "medium",
};
export const RECOMMENDED_REVIEW: RubricPassChoice = {
  model: "openai.gpt-6-luna",
  effort: "medium",
};

export function rubricTestModelLabel(id: string): string {
  return RUBRIC_TEST_MODELS.find((model) => model.id === id)?.label ?? id;
}

export function rubricTestEffortLabel(id: string): string {
  return RUBRIC_TEST_EFFORTS.find((effort) => effort.id === id)?.label ?? id;
}

/** The efforts `model` accepts, in `RUBRIC_TEST_EFFORTS` order. */
export function rubricTestEfforts(model: string): readonly RubricTestEffort[] {
  return (
    RUBRIC_TEST_MODELS.find((option) => option.id === model)?.efforts ?? []
  );
}

/** "GPT-6.2 Sol at medium effort", or "GPT-6 Luna with no reasoning". */
export function rubricPassLabel(result: {
  effort: string;
  model: string;
}): string {
  const model = rubricTestModelLabel(result.model);
  return result.effort === "none"
    ? `${model} with no reasoning`
    : `${model} at ${rubricTestEffortLabel(result.effort).toLowerCase()} effort`;
}

/**
 * Each pass sends the whole PDF, and Luna reads it as page images at about
 * 3,800 input tokens a page, so the byte cap is also a cost cap.
 */
export const MAX_SUBMISSION_BYTES = 10 * 1024 * 1024;
export const MAX_SUBMISSIONS = 20;
export const MAX_RUBRIC_FILE_BYTES = 256 * 1024;

/**
 * One criterion's comment. The prompt asks for 40 words; this ceiling is what
 * the first pass may return and what the review takes back from the browser,
 * so a first pass the grader accepted never fails its own review.
 */
export const MAX_SCORE_COMMENT_LENGTH = 2000;

/**
 * Where a pick's miss shows: the prompt asks for about 25 words. The parser
 * cuts it to this many code points, and the review takes no more back from the
 * browser.
 */
export const MAX_PICK_WHERE_LENGTH = 500;

/** A canned comment one pass picked, and where the submission shows the miss. */
export interface CannedPick {
  comment: string;
  /**
   * Blank when the grader named no place: the prompt asks for one, but strict
   * mode takes no `minLength`, so nothing refuses a blank.
   */
  where: string;
}

/** One criterion's score from one pass. */
export interface CriterionScore {
  /** The canned comments the pass picked, in the set's order (#932). */
  canned: CannedPick[];
  /** The grader's own words: blank when its canned picks say it all. */
  comment: string;
  criterionId: string;
  points: number;
}

export interface RubricPassResult {
  effort: string;
  model: string;
  scores: CriterionScore[];
  total: number;
}

/** Where one PDF is in its two passes, as the page shows it. */
export type SubmissionStatus =
  /** A retried review keeps its first pass on show while it waits. */
  | { phase: "queued"; first?: RubricPassResult | undefined }
  | { phase: "grading" }
  | { phase: "reviewing"; first: RubricPassResult }
  | { phase: "done"; first: RubricPassResult; reviewed: RubricPassResult }
  | { phase: "failed"; error: string; first?: RubricPassResult | undefined };

export interface GradedSubmission {
  fileName: string;
  status: SubmissionStatus;
}

interface CsvRow {
  canned: CannedPick[];
  comment: string;
  criterion: string;
  fileName: string;
  firstPass: number;
  gradingEffort: string;
  gradingModel: string;
  pointsPossible: number;
  reviewEffort: string;
  reviewed: number | null;
  reviewer: string;
}

/** "No repetitions. (Table 2, every row)", or the comment alone. */
function pickText(pick: CannedPick): string {
  return pick.where ? `${pick.comment} (${pick.where})` : pick.comment;
}

/**
 * With canned comments, the picks and the grader's own words in columns of
 * their own, so a reader tells reviewed wording from new (#932); without, the
 * one comment column a run has always had.
 */
function csvColumns(gradedWithSet: boolean): CsvColumn<CsvRow>[] {
  const comments: CsvColumn<CsvRow>[] = gradedWithSet
    ? [
        // One comment a line: a canned comment may hold the "; " that
        // `toCsv` joins an array with.
        {
          header: "Canned comments",
          value: (row) => row.canned.map(pickText).join("\n"),
        },
        { header: "Own words", value: (row) => row.comment },
      ]
    : [{ header: "Comment", value: (row) => row.comment }];
  return [
    { header: "File", value: (row) => row.fileName },
    { header: "Criterion", value: (row) => row.criterion },
    { header: "Points possible", value: (row) => row.pointsPossible },
    { header: "First pass", value: (row) => row.firstPass },
    { header: "Reviewed", value: (row) => row.reviewed },
    {
      header: "Changed",
      value: (row) =>
        row.reviewed !== null && row.reviewed !== row.firstPass ? "yes" : "",
    },
    ...comments,
    { header: "Grading model", value: (row) => row.gradingModel },
    { header: "Grading effort", value: (row) => row.gradingEffort },
    { header: "Reviewer", value: (row) => row.reviewer },
    { header: "Review effort", value: (row) => row.reviewEffort },
  ];
}

/**
 * One row per PDF and criterion, for every PDF with at least a first pass. A
 * PDF whose review failed keeps its first-pass row with Reviewed blank, so
 * the file never claims a check that did not happen. A criterion that earns
 * full marks in the pass the row shows has no comment, canned or own words:
 * the prompt asks what earned them, which the page shows and the file leaves
 * out. A criterion worth no points keeps its comment, its only result.
 */
export function rubricTestCsv(
  rubric: CanvasRubric,
  submissions: GradedSubmission[],
  gradedWithSet = false
): string {
  const rows = submissions.flatMap(({ fileName, status }) => {
    const first = "first" in status ? status.first : undefined;
    if (!first) {
      return [];
    }
    const reviewed = status.phase === "done" ? status.reviewed : undefined;
    return rubric.criteria.map((criterion, i) => {
      const firstScore = first.scores[i];
      const reviewedScore = reviewed?.scores[i];
      // Picks and own words from one pass, so a row never pairs the review's
      // picks with the first pass's words.
      const shown = reviewedScore ?? firstScore;
      const fullMarks =
        criterion.maxPoints > 0 &&
        shown !== undefined &&
        shown.points >= criterion.maxPoints;
      return {
        fileName,
        criterion: criterion.name,
        pointsPossible: criterion.maxPoints,
        firstPass: firstScore?.points ?? 0,
        reviewed: reviewedScore?.points ?? null,
        canned: fullMarks ? [] : (shown?.canned ?? []),
        comment: fullMarks ? "" : (shown?.comment ?? ""),
        gradingModel: rubricTestModelLabel(first.model),
        gradingEffort: rubricTestEffortLabel(first.effort),
        reviewer: reviewed ? rubricTestModelLabel(reviewed.model) : "",
        reviewEffort: reviewed ? rubricTestEffortLabel(reviewed.effort) : "",
      };
    });
  });
  return toCsv(csvColumns(gradedWithSet), rows);
}
