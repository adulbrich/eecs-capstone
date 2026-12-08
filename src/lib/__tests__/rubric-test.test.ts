import { fc, test } from "@fast-check/vitest";
import { describe, expect, it } from "vitest";
import { MANTLE_REASONING_EFFORTS } from "#/lib/_internal/bedrock-mantle";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import type { RubricPassResult } from "#/lib/rubric-test";
import {
  RECOMMENDED_GRADING,
  RECOMMENDED_REVIEW,
  RUBRIC_TEST_EFFORT_IDS,
  RUBRIC_TEST_MODEL_IDS,
  RUBRIC_TEST_MODELS,
  rubricPassLabel,
  rubricTestCsv,
  rubricTestEfforts,
} from "#/lib/rubric-test";
import { trickyText } from "#/test/shared/arbitraries";

describe("rubric test choices", () => {
  it("labels exactly the efforts Mantle takes", () => {
    expect(RUBRIC_TEST_EFFORT_IDS).toEqual([...MANTLE_REASONING_EFFORTS]);
  });

  it("offers no effort above medium, which ran past CloudFront's 30 s", () => {
    for (const model of RUBRIC_TEST_MODELS) {
      expect(
        rubricTestEfforts(model.id).filter(
          (effort) => !["none", "low", "medium"].includes(effort)
        )
      ).toEqual([]);
    }
  });

  it("offers none only on the models that take it", () => {
    expect(
      Object.fromEntries(
        RUBRIC_TEST_MODELS.map((model) => [
          model.id,
          rubricTestEfforts(model.id).includes("none"),
        ])
      )
    ).toEqual({
      "openai.gpt-6-luna": true,
      "openai.gpt-6.1-terra": true,
      "openai.gpt-6.2-sol": false,
      "openai.gpt-6.2-astra": false,
    });
  });

  it.each([
    ["grading", RECOMMENDED_GRADING],
    ["review", RECOMMENDED_REVIEW],
  ])("recommends a %s effort its model takes", (_, choice) => {
    expect(rubricTestEfforts(choice.model)).toContain(choice.effort);
  });

  it.each([
    ["openai.gpt-6.2-sol", "xhigh", "GPT-6.2 Sol at extra high effort"],
    ["openai.gpt-6-luna", "none", "GPT-6 Luna with no reasoning"],
  ])("names the pass %s at %s as %s", (model, effort, label) => {
    expect(rubricPassLabel({ model, effort })).toBe(label);
  });
});

const RUBRIC: CanvasRubric = {
  name: "Lab 3",
  pointsPossible: 10,
  criteria: [
    {
      id: "c1",
      name: "Method",
      description: "",
      useRange: false,
      maxPoints: 5,
      ratings: [{ name: "Full", description: "", points: 5 }],
    },
    {
      id: "c2",
      name: "Table",
      description: "",
      useRange: true,
      maxPoints: 5,
      ratings: [{ name: "Full", description: "", points: 5 }],
    },
  ],
};

const FIRST: RubricPassResult = {
  model: "openai.gpt-6.2-sol",
  effort: "medium",
  total: 5,
  scores: [
    { criterionId: "c1", points: 5, canned: [], comment: "First c1." },
    { criterionId: "c2", points: 0, canned: [], comment: "First c2." },
  ],
};

const REVIEWED: RubricPassResult = {
  model: "openai.gpt-6-luna",
  effort: "high",
  total: 6,
  scores: [
    { criterionId: "c1", points: 5, canned: [], comment: "Reviewed c1." },
    {
      criterionId: "c2",
      points: 1,
      canned: [],
      comment: "Reviewed c2, with a comma.",
    },
  ],
};

describe("rubricTestCsv", () => {
  it("writes a row per PDF and criterion, flagging a changed score", () => {
    const csv = rubricTestCsv(RUBRIC, [
      {
        fileName: "a.pdf",
        status: { phase: "done", first: FIRST, reviewed: REVIEWED },
      },
    ]);
    expect(csv.split("\r\n")).toEqual([
      "File,Criterion,Points possible,First pass,Reviewed,Changed,Comment,Grading model,Grading effort,Reviewer,Review effort",
      "a.pdf,Method,5,5,5,,,GPT-6.2 Sol,Medium,GPT-6 Luna,High",
      'a.pdf,Table,5,0,1,yes,"Reviewed c2, with a comma.",GPT-6.2 Sol,Medium,GPT-6 Luna,High',
    ]);
  });

  it("labels the grader's own words apart from canned picks and their places, from one pass", () => {
    const csv = rubricTestCsv(
      RUBRIC,
      [
        {
          fileName: "a.pdf",
          status: {
            phase: "done",
            first: {
              ...FIRST,
              scores: FIRST.scores.map((score) => ({
                ...score,
                canned: [{ comment: "First pick.", where: "p. 1" }],
              })),
            },
            reviewed: {
              ...REVIEWED,
              scores: REVIEWED.scores.map((score, i) => ({
                ...score,
                canned:
                  i === 0
                    ? [{ comment: "Stray pick.", where: "p. 1" }]
                    : [
                        { comment: "No hardware.", where: "Setup, para. 2" },
                        { comment: "No repeats.", where: "" },
                      ],
              })),
            },
          },
        },
      ],
      true
    );
    expect(csv.split("\r\n")).toEqual([
      "File,Criterion,Points possible,First pass,Reviewed,Changed,Canned comments,Own words,Grading model,Grading effort,Reviewer,Review effort",
      "a.pdf,Method,5,5,5,,,,GPT-6.2 Sol,Medium,GPT-6 Luna,High",
      'a.pdf,Table,5,0,1,yes,"No hardware. (Setup, para. 2)\nNo repeats.","Reviewed c2, with a comma.",GPT-6.2 Sol,Medium,GPT-6 Luna,High',
    ]);
  });

  it("keeps an unreviewed first pass with Reviewed blank, and skips a PDF with none", () => {
    const csv = rubricTestCsv(RUBRIC, [
      {
        fileName: "b.pdf",
        status: { phase: "failed", error: "x", first: FIRST },
      },
      { fileName: "c.pdf", status: { phase: "failed", error: "x" } },
      { fileName: "d.pdf", status: { phase: "grading" } },
    ]);
    expect(csv.split("\r\n").slice(1)).toEqual([
      "b.pdf,Method,5,5,,,,GPT-6.2 Sol,Medium,,",
      "b.pdf,Table,5,0,,,First c2.,GPT-6.2 Sol,Medium,,",
    ]);
  });

  it("drops a comment by the reviewed score, not the first pass's", () => {
    const csv = rubricTestCsv(RUBRIC, [
      {
        fileName: "a.pdf",
        status: {
          phase: "done",
          first: {
            ...FIRST,
            scores: [
              {
                criterionId: "c1",
                points: 5,
                canned: [],
                comment: "First c1.",
              },
              {
                criterionId: "c2",
                points: 3,
                canned: [],
                comment: "First c2.",
              },
            ],
          },
          reviewed: {
            ...REVIEWED,
            scores: [
              {
                criterionId: "c1",
                points: 4,
                canned: [],
                comment: "Reviewed c1.",
              },
              {
                criterionId: "c2",
                points: 5,
                canned: [],
                comment: "Reviewed c2.",
              },
            ],
          },
        },
      },
    ]);
    expect(csv.split("\r\n").slice(1)).toEqual([
      "a.pdf,Method,5,5,4,yes,Reviewed c1.,GPT-6.2 Sol,Medium,GPT-6 Luna,High",
      "a.pdf,Table,5,3,5,yes,,GPT-6.2 Sol,Medium,GPT-6 Luna,High",
    ]);
  });

  it.each([
    {
      when: "just under full marks",
      criterion: {
        id: "c1",
        name: "Table",
        description: "",
        useRange: true,
        maxPoints: 5,
        ratings: [{ name: "Full", description: "", points: 5 }],
      },
      points: 4.5,
      row: "a.pdf,Table,5,4.5,,,Kept.,GPT-6.2 Sol,Medium,,",
    },
    {
      when: "on a criterion worth no points",
      criterion: {
        id: "c1",
        name: "Notes",
        description: "",
        useRange: false,
        maxPoints: 0,
        ratings: [{ name: "Noted", description: "", points: 0 }],
      },
      points: 0,
      row: "a.pdf,Notes,0,0,,,Kept.,GPT-6.2 Sol,Medium,,",
    },
  ])("keeps the comment $when", ({ criterion, points, row }) => {
    const rubric: CanvasRubric = {
      name: "Lab 3",
      pointsPossible: criterion.maxPoints,
      criteria: [criterion],
    };
    const csv = rubricTestCsv(rubric, [
      {
        fileName: "a.pdf",
        status: {
          phase: "failed",
          error: "x",
          first: {
            ...FIRST,
            scores: [
              { criterionId: "c1", points, canned: [], comment: "Kept." },
            ],
          },
        },
      },
    ]);
    expect(csv.split("\r\n").slice(1)).toEqual([row]);
  });
});

describe("rubricTestEfforts", () => {
  it("lists each model's efforts in RUBRIC_TEST_EFFORTS order, once each", () => {
    for (const model of RUBRIC_TEST_MODELS) {
      const order = rubricTestEfforts(model.id).map((effort) =>
        RUBRIC_TEST_EFFORT_IDS.indexOf(effort)
      );
      expect(order.length).toBeGreaterThan(0);
      expect(order).toEqual([...new Set(order)].sort((a, b) => a - b));
    }
  });

  test.prop([
    fc
      .oneof(
        trickyText(),
        fc.constantFrom("", "__proto__", "constructor", " openai.gpt-6-luna")
      )
      .filter(
        (id) => !(RUBRIC_TEST_MODEL_IDS as readonly string[]).includes(id)
      ),
  ])("offers an unknown model nothing", (id) => {
    expect(rubricTestEfforts(id)).toEqual([]);
  });
});
