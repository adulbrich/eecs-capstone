/**
 * What the rubric test page and its two server functions share: the models a
 * staff member may pick, the reviewer, the upload bounds and the result
 * shapes. Client-safe; the prompts live in `rubric-test-core.ts`.
 */

import type { CanvasRubric } from "#/lib/canvas-rubric";
import type { CsvColumn } from "#/lib/csv";
import { toCsv } from "#/lib/csv";

/**
 * The grading pass's choices, as Bedrock Mantle names them. Every one is
 * served under `/openai/v1` in us-east-1, the region the app's other Mantle
 * calls already use. There is no GPT-6.2 Luna or Terra, so each tier's newest
 * model is offered.
 */
export const RUBRIC_TEST_MODELS = [
  { id: "openai.gpt-6-luna", label: "GPT-6 Luna" },
  { id: "openai.gpt-6.1-terra", label: "GPT-6.1 Terra" },
  { id: "openai.gpt-6.2-sol", label: "GPT-6.2 Sol" },
  { id: "openai.gpt-6.2-astra", label: "GPT-6.2 Astra" },
] as const;

export type RubricTestModel = (typeof RUBRIC_TEST_MODELS)[number]["id"];

export const RUBRIC_TEST_MODEL_IDS = RUBRIC_TEST_MODELS.map(
  (model) => model.id
) as [RubricTestModel, ...RubricTestModel[]];

/** The second pass always runs on Luna, whatever graded the first. */
export const RUBRIC_REVIEW_MODEL: RubricTestModel = "openai.gpt-6-luna";

export function rubricTestModelLabel(id: string): string {
  return RUBRIC_TEST_MODELS.find((model) => model.id === id)?.label ?? id;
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

/** One criterion's score from one pass. */
export interface CriterionScore {
  comment: string;
  criterionId: string;
  points: number;
}

export interface RubricPassResult {
  model: string;
  scores: CriterionScore[];
  total: number;
}

/** Where one PDF is in its two passes, as the page shows it. */
export type SubmissionStatus =
  | { phase: "queued" }
  | { phase: "grading" }
  | { phase: "reviewing"; first: RubricPassResult }
  | { phase: "done"; first: RubricPassResult; reviewed: RubricPassResult }
  | { phase: "failed"; error: string; first?: RubricPassResult | undefined };

export interface GradedSubmission {
  fileName: string;
  status: SubmissionStatus;
}

interface CsvRow {
  comment: string;
  criterion: string;
  fileName: string;
  firstPass: number;
  gradingModel: string;
  pointsPossible: number;
  reviewed: number | null;
  reviewer: string;
}

const CSV_COLUMNS: CsvColumn<CsvRow>[] = [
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
  { header: "Comment", value: (row) => row.comment },
  { header: "Grading model", value: (row) => row.gradingModel },
  { header: "Reviewer", value: (row) => row.reviewer },
];

/**
 * One row per PDF and criterion, for every PDF with at least a first pass. A
 * PDF whose review failed keeps its first-pass row with Reviewed blank, so
 * the file never claims a check that did not happen.
 */
export function rubricTestCsv(
  rubric: CanvasRubric,
  submissions: GradedSubmission[]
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
      return {
        fileName,
        criterion: criterion.name,
        pointsPossible: criterion.maxPoints,
        firstPass: firstScore?.points ?? 0,
        reviewed: reviewedScore?.points ?? null,
        comment: reviewedScore?.comment ?? firstScore?.comment ?? "",
        gradingModel: rubricTestModelLabel(first.model),
        reviewer: reviewed ? rubricTestModelLabel(reviewed.model) : "",
      };
    });
  });
  return toCsv(CSV_COLUMNS, rows);
}
