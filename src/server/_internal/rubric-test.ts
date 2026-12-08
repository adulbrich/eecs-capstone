import { z } from "zod";
import { requireUser } from "#/lib/_internal/auth-guards";
import type { ResponsesFn } from "#/lib/_internal/bedrock-mantle";
import type { CannedCommentSet, CannedComments } from "#/lib/canned-comments";
import {
  CANNED_COMMENT_MODES,
  cleanCannedComments,
  MAX_CANNED_COMMENT_LENGTH,
  MAX_CANNED_COMMENTS,
} from "#/lib/canned-comments";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import { parseCanvasRubricCsv } from "#/lib/canvas-rubric";
import type {
  CriterionScore,
  RubricPassChoice,
  RubricPassResult,
} from "#/lib/rubric-test";
import {
  MAX_PICK_WHERE_LENGTH,
  MAX_RUBRIC_FILE_BYTES,
  MAX_SCORE_COMMENT_LENGTH,
  MAX_SUBMISSION_BYTES,
  RUBRIC_TEST_EFFORT_IDS,
  RUBRIC_TEST_MODEL_IDS,
  rubricTestEfforts,
  rubricTestModelLabel,
} from "#/lib/rubric-test";
import { assertStaff } from "#/lib/viewer";
import { recordReviewUsage } from "./ai-review-usage";
import type { RubricRun } from "./rubric-test-core";
import {
  runCannedCommentGeneration,
  runRubricGrade,
  runRubricReview,
} from "./rubric-test-core";

interface AuthUser {
  id: string;
  role?: string | null | undefined;
}

/**
 * The page sends the rubric file's text with every pass rather than a parsed
 * rubric, so the parser that showed staff the criteria is the one that
 * validates them here, and there is no second schema to drift from it.
 */
function readRubric(form: FormData): CanvasRubric {
  const text = form.get("rubric");
  if (typeof text !== "string" || !text) {
    throw new Error("Missing rubric file");
  }
  if (new TextEncoder().encode(text).byteLength > MAX_RUBRIC_FILE_BYTES) {
    throw new Error("The rubric file is too large.");
  }
  const name = String(form.get("rubricName") ?? "");
  const rubric = parseCanvasRubricCsv(text).find(
    (candidate) => candidate.name === name
  );
  if (!rubric) {
    throw new Error("That rubric is not in the file.");
  }
  return rubric;
}

const PDF_MAGIC = "%PDF-";

async function readSubmission(form: FormData): Promise<string> {
  const file = form.get("submission");
  if (!(file instanceof File)) {
    throw new Error("Missing submission PDF");
  }
  if (file.size > MAX_SUBMISSION_BYTES) {
    throw new Error(
      `The PDF is over ${MAX_SUBMISSION_BYTES / 1024 / 1024} MB.`
    );
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  // By content, not by the browser's claimed type: the model is told it is
  // reading a PDF, and Mantle rejects anything else with a 400 the page could
  // only report as "couldn't grade".
  if (bytes.subarray(0, PDF_MAGIC.length).toString("latin1") !== PDF_MAGIC) {
    throw new Error("That file is not a PDF.");
  }
  return bytes.toString("base64");
}

const modelSchema = z.enum(RUBRIC_TEST_MODEL_IDS);
const effortSchema = z.enum(RUBRIC_TEST_EFFORT_IDS);

/**
 * The model and effort the page sent for this pass. A pair Mantle would 400
 * on is refused here, before the PDF is read or a call is paid for.
 */
function readChoice(form: FormData): RubricPassChoice {
  const model = modelSchema.parse(form.get("model"));
  const effort = effortSchema.parse(form.get("effort"));
  if (!rubricTestEfforts(model).includes(effort)) {
    throw new Error(
      `${rubricTestModelLabel(model)} cannot run at effort "${effort}".`
    );
  }
  return { model, effort };
}

const setSchema = z.object({
  mode: z.enum(CANNED_COMMENT_MODES),
  comments: z.record(
    z.string(),
    z.array(z.string().max(MAX_CANNED_COMMENT_LENGTH)).max(MAX_CANNED_COMMENTS)
  ),
});

/**
 * The canned comments the page accepted, or null for none. They are staff's
 * text and go into the prompt, so the server cleans them with the page's own
 * rules rather than trusting that the page did; a set with no comment left
 * grades exactly as no set.
 */
function readCannedComments(
  form: FormData,
  rubric: CanvasRubric
): CannedCommentSet | null {
  const text = form.get("cannedComments");
  if (text === null) {
    return null;
  }
  let set: z.infer<typeof setSchema>;
  try {
    set = setSchema.parse(JSON.parse(String(text)));
  } catch (error) {
    throw new Error("The canned comments could not be read.", {
      cause: error,
    });
  }
  const comments = cleanCannedComments(rubric, set.comments);
  return comments ? { comments, mode: set.mode } : null;
}

/**
 * The first pass comes back from the browser, so it is checked against the
 * rubric and the set before the review model reads it: one score per
 * criterion id, no strays, and every pick one of its criterion's comments.
 */
function readFirstPass(
  form: FormData,
  rubric: CanvasRubric,
  set: CannedCommentSet | null
): CriterionScore[] {
  const scoreSchema = z.object({
    criterionId: z.string(),
    points: z.number().finite(),
    canned: z
      .array(
        z.object({
          comment: z.string(),
          where: z.string().max(MAX_PICK_WHERE_LENGTH),
        })
      )
      .max(MAX_CANNED_COMMENTS),
    comment: z.string().max(MAX_SCORE_COMMENT_LENGTH),
  });
  let scores: CriterionScore[];
  try {
    scores = z
      .array(scoreSchema)
      .parse(JSON.parse(String(form.get("firstPass") ?? "")));
  } catch (error) {
    throw new Error("Missing first-pass scores", { cause: error });
  }
  const ids = rubric.criteria.map((criterion) => criterion.id);
  if (
    scores.length !== ids.length ||
    scores.some((score, i) => score.criterionId !== ids[i])
  ) {
    throw new Error("The first-pass scores do not match the rubric.");
  }
  const picksFit = scores.every((score) => {
    const comments = set?.comments[score.criterionId] ?? [];
    return score.canned.every((pick) => comments.includes(pick.comment));
  });
  if (!picksFit) {
    throw new Error(
      "The first-pass comments do not match the canned comments."
    );
  }
  return scores;
}

/**
 * Metered on whether a paid call happened, as every Mantle feature is; there
 * is no limit to check first (see `AiFeature`).
 */
async function finish<T>(viewer: AuthUser, run: RubricRun<T>): Promise<T> {
  if (run.called) {
    await recordReviewUsage({
      feature: "rubric-test",
      userId: viewer.id,
      model: run.model,
      reasoningEffort: run.reasoningEffort,
      inputTokens: run.usage?.inputTokens,
      outputTokens: run.usage?.outputTokens,
      reasoningTokens: run.usage?.reasoningTokens,
      outcome: run.outcome,
    });
  }
  if (run.error || run.result === null) {
    throw new Error(run.error ?? "Couldn't grade this submission.");
  }
  return run.result;
}

/**
 * The first pass: one PDF, one call, so no request chains two calls under
 * CloudFront's 30 s origin read timeout; the page fans out. A call past it
 * fails in the browser while the server waits on, up to Mantle's own 60 s
 * abort, so the efforts offered are the ones that answer well inside 30 s.
 */
export async function gradeRubricSubmissionAs(
  viewer: AuthUser,
  form: FormData,
  invoke?: ResponsesFn
): Promise<RubricPassResult> {
  assertStaff(viewer);
  const rubric = readRubric(form);
  const choice = readChoice(form);
  const set = readCannedComments(form, rubric);
  const pdf = await readSubmission(form);
  return finish(viewer, await runRubricGrade(rubric, pdf, choice, set, invoke));
}

/** The second pass, with the first pass's scores to check. */
export async function reviewRubricGradeAs(
  viewer: AuthUser,
  form: FormData,
  invoke?: ResponsesFn
): Promise<RubricPassResult> {
  assertStaff(viewer);
  const rubric = readRubric(form);
  const choice = readChoice(form);
  const set = readCannedComments(form, rubric);
  const firstPass = readFirstPass(form, rubric, set);
  const pdf = await readSubmission(form);
  return finish(
    viewer,
    await runRubricReview(rubric, pdf, firstPass, choice, set, invoke)
  );
}

/**
 * A draft set of canned comments for staff to review: one call with the
 * Grading pass's model and effort, sent the rubric and no PDF.
 */
export async function generateCannedCommentsAs(
  viewer: AuthUser,
  form: FormData,
  invoke?: ResponsesFn
): Promise<CannedComments> {
  assertStaff(viewer);
  const rubric = readRubric(form);
  const choice = readChoice(form);
  return finish(
    viewer,
    await runCannedCommentGeneration(rubric, choice, invoke)
  );
}

export async function gradeRubricSubmissionForCurrentUser(form: FormData) {
  const viewer = await requireUser();
  return gradeRubricSubmissionAs(viewer, form);
}

export async function reviewRubricGradeForCurrentUser(form: FormData) {
  const viewer = await requireUser();
  return reviewRubricGradeAs(viewer, form);
}

export async function generateCannedCommentsForCurrentUser(form: FormData) {
  const viewer = await requireUser();
  return generateCannedCommentsAs(viewer, form);
}
