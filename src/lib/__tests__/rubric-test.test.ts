import { describe, expect, it } from "vitest";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import type { RubricPassResult } from "#/lib/rubric-test";
import { rubricTestCsv } from "#/lib/rubric-test";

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
  total: 5,
  scores: [
    { criterionId: "c1", points: 5, comment: "First c1." },
    { criterionId: "c2", points: 0, comment: "First c2." },
  ],
};

const REVIEWED: RubricPassResult = {
  model: "openai.gpt-6-luna",
  total: 6,
  scores: [
    { criterionId: "c1", points: 5, comment: "Reviewed c1." },
    { criterionId: "c2", points: 1, comment: "Reviewed c2, with a comma." },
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
      "File,Criterion,Points possible,First pass,Reviewed,Changed,Comment,Grading model,Reviewer",
      "a.pdf,Method,5,5,5,,Reviewed c1.,GPT-6.2 Sol,GPT-6 Luna",
      'a.pdf,Table,5,0,1,yes,"Reviewed c2, with a comma.",GPT-6.2 Sol,GPT-6 Luna',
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
      "b.pdf,Method,5,5,,,First c1.,GPT-6.2 Sol,",
      "b.pdf,Table,5,0,,,First c2.,GPT-6.2 Sol,",
    ]);
  });
});
