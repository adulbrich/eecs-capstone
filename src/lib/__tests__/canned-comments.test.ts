import { fc, test } from "@fast-check/vitest";
import { describe, expect, it } from "vitest";
import type { CannedComments } from "#/lib/canned-comments";
import {
  cannedCommentId,
  cannedCommentsCsv,
  cannedCommentsToSend,
  cleanCannedComments,
  MAX_CANNED_COMMENT_LENGTH,
  MAX_CANNED_COMMENTS,
  normalizeCannedComment,
  parseCannedCommentsCsv,
} from "#/lib/canned-comments";
import type { CanvasRubric, RubricCriterion } from "#/lib/canvas-rubric";
import { trickyText } from "#/test/shared/arbitraries";

function criterion(id: string, name: string): RubricCriterion {
  return {
    id,
    name,
    description: "",
    useRange: false,
    maxPoints: 5,
    ratings: [{ name: "Full", description: "", points: 5 }],
  };
}

const RUBRIC: CanvasRubric = {
  name: "Proposal",
  pointsPossible: 10,
  criteria: [
    criterion("c1", "Problem framing"),
    criterion("c2", "-Scope, milestones"),
  ],
};

describe("cleanCannedComments", () => {
  it("normalizes, drops blank comments and criteria left with none", () => {
    expect(
      cleanCannedComments(RUBRIC, {
        c1: ["  Names no\n stakeholder. ", "   "],
        c2: [""],
      })
    ).toEqual({ c1: ["Names no stakeholder."] });
  });

  it("is null when no criterion has a comment, so it grades as no set", () => {
    expect(cleanCannedComments(RUBRIC, {})).toBeNull();
    expect(cleanCannedComments(RUBRIC, { c1: [" "] })).toBeNull();
  });

  it.each([
    [{ c9: ["A miss."] }, "The comments do not match this rubric."],
    [
      { c1: ["A miss.", "A  miss. "] },
      "Problem framing: This comment is listed twice.",
    ],
    [
      { c1: ["x".repeat(MAX_CANNED_COMMENT_LENGTH + 1)] },
      `Problem framing: Keep it under ${MAX_CANNED_COMMENT_LENGTH} characters.`,
    ],
    [
      {
        c1: Array.from(
          { length: MAX_CANNED_COMMENTS + 1 },
          (_, i) => `Miss ${i}.`
        ),
      },
      `Problem framing has ${MAX_CANNED_COMMENTS + 1} comments; the most a criterion takes is ${MAX_CANNED_COMMENTS}.`,
    ],
  ])("refuses %j", (comments, message) => {
    expect(() => cleanCannedComments(RUBRIC, comments)).toThrow(message);
  });

  it("takes a comment exactly at the length cap", () => {
    const comment = "x".repeat(MAX_CANNED_COMMENT_LENGTH);
    expect(cleanCannedComments(RUBRIC, { c1: [comment] })).toEqual({
      c1: [comment],
    });
  });
});

describe("cannedCommentsToSend", () => {
  const comments = { c1: ["A miss."] };

  it("sends an accepted set with its mode", () => {
    expect(
      cannedCommentsToSend(RUBRIC, { accepted: true, comments }, "canned-only")
    ).toEqual({ set: { comments, mode: "canned-only" } });
  });

  it("never sends a draft", () => {
    expect(
      cannedCommentsToSend(RUBRIC, { accepted: false, comments }, "mixed")
    ).toEqual({
      error:
        "Review the draft comments, then use them or discard them before grading.",
    });
  });

  it("sends no set for none, or for one with no comment left", () => {
    expect(cannedCommentsToSend(RUBRIC, null, "mixed")).toEqual({ set: null });
    expect(
      cannedCommentsToSend(
        RUBRIC,
        { accepted: false, comments: { c1: [" "] } },
        "mixed"
      )
    ).toEqual({ set: null });
  });

  it("reports what cleaning refuses", () => {
    expect(
      cannedCommentsToSend(
        RUBRIC,
        { accepted: true, comments: { c1: ["A.", "A."] } },
        "mixed"
      )
    ).toEqual({ error: "Problem framing: This comment is listed twice." });
  });
});

it("numbers comment ids from 1 within their criterion", () => {
  expect(cannedCommentId("c3", 0)).toBe("c3-1");
  expect(cannedCommentId("c3", 1)).toBe("c3-2");
});

describe("parseCannedCommentsCsv", () => {
  it("matches rows to criteria by name, in any order", () => {
    const csv =
      'Criterion,Comment\r\n"\'-Scope, milestones",No dates.\r\nProblem framing,No stakeholder.\r\nProblem framing,No evidence.';
    expect(parseCannedCommentsCsv(csv, RUBRIC)).toEqual({
      c1: ["No stakeholder.", "No evidence."],
      c2: ["No dates."],
    });
  });

  it.each([
    ["Name,Text\r\nProblem framing,A.", "This is not a comments file."],
    // One format, the one Export writes: a guessed delimiter would read this.
    [
      "Criterion;Comment\r\nProblem framing;A miss, and another.",
      "This is not a comments file.",
    ],
    [
      "Criterion,Comment\r\nConclusion,A.",
      '"Conclusion" is not a criterion of "Proposal".',
    ],
    ["Criterion,Comment", "The comments file has no comments."],
    ['Criterion,Comment\r\nProblem framing,"A.', "never closes"],
    ['Criterion,Comment\r\nProblem framing,"A." B.', "a quote out of place"],
  ])("refuses %j", (csv, message) => {
    expect(() => parseCannedCommentsCsv(csv, RUBRIC)).toThrow(message);
  });

  it("refuses a name two criteria share", () => {
    const twins: CanvasRubric = {
      ...RUBRIC,
      criteria: [criterion("c1", "Design"), criterion("c2", "Design")],
    };
    expect(() =>
      parseCannedCommentsCsv("Criterion,Comment\r\nDesign,A.", twins)
    ).toThrow('Two criteria of "Proposal" are named "Design"');
  });
});

const comment = fc.oneof(
  trickyText({ minLength: 1, maxLength: 40 }),
  fc
    .tuple(
      fc.constantFrom("=", "+", "-", "@", "'", "'=", '"', ","),
      trickyText({ maxLength: 20 })
    )
    .map(([lead, rest]) => lead + rest)
);

const commentSet: fc.Arbitrary<CannedComments> = fc.record(
  {
    c1: fc.uniqueArray(comment.map(normalizeCannedComment), {
      maxLength: MAX_CANNED_COMMENTS,
    }),
    c2: fc.uniqueArray(comment.map(normalizeCannedComment), {
      maxLength: MAX_CANNED_COMMENTS,
    }),
  },
  { requiredKeys: [] }
);

describe("cannedCommentsCsv", () => {
  it("leaves out blank and repeated comments, so a draft mid-edit loads back", () => {
    const csv = cannedCommentsCsv(RUBRIC, {
      c1: ["No stakeholder.", " No  stakeholder. ", "", "  "],
    });
    expect(parseCannedCommentsCsv(csv, RUBRIC)).toEqual({
      c1: ["No stakeholder."],
    });
  });
});

describe("a saved set", () => {
  test.prop([commentSet])("loads back as cleaning leaves it", (comments) => {
    const cleaned = cleanCannedComments(RUBRIC, comments);
    fc.pre(cleaned !== null);
    expect(
      parseCannedCommentsCsv(
        cannedCommentsCsv(RUBRIC, cleaned as CannedComments),
        RUBRIC
      )
    ).toEqual(cleaned);
  });
});
