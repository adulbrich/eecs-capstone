import { fc, test } from "@fast-check/vitest";
import { describe, expect, it, vi } from "vitest";
import type { MantleResponse } from "#/lib/_internal/bedrock-mantle";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import { MAX_CRITERION_RATINGS } from "#/lib/canvas-rubric";
import { MAX_SCORE_COMMENT_LENGTH } from "#/lib/rubric-test";
import {
  strayBrackets,
  tagBreakingText,
  tagsIn,
} from "#/test/shared/arbitraries";
import {
  firstPassSource,
  GRADE_INSTRUCTIONS,
  parseScores,
  REVIEW_INSTRUCTIONS,
  rubricSource,
  runRubricGrade,
  runRubricReview,
  SCORE_TOOL_NAME,
  scoreToolParameters,
} from "../_internal/rubric-test-core";

const RUBRIC: CanvasRubric = {
  name: "Lab 3",
  pointsPossible: 10,
  criteria: [
    {
      id: "c1",
      name: "Method",
      description: "Reproducible.",
      useRange: false,
      maxPoints: 5,
      ratings: [
        { name: "Full", description: "All three.", points: 5 },
        { name: "Partial", description: "", points: 2.5 },
        { name: "None", description: "", points: 0 },
      ],
    },
    {
      id: "c2",
      name: "Table",
      description: "",
      useRange: true,
      maxPoints: 5,
      ratings: [
        { name: "Full", description: "", points: 5 },
        { name: "None", description: "", points: 0 },
      ],
    },
  ],
};

function toolResponse(input: unknown, status = "completed"): MantleResponse {
  return {
    status,
    output: [
      {
        type: "function_call",
        name: SCORE_TOOL_NAME,
        arguments: JSON.stringify(input),
      },
    ],
    usage: {
      input_tokens: 2000,
      output_tokens: 300,
      output_tokens_details: { reasoning_tokens: 100 },
    },
  };
}

const GOOD = {
  c1: { comment: "No hardware model.", points: 2.5 },
  c2: { comment: "Table covers two of three algorithms.", points: 3.333 },
};

describe("scoreToolParameters", () => {
  it("requires every criterion, and holds a non-range one to its ratings", () => {
    const parameters = scoreToolParameters(RUBRIC);
    expect(parameters.required).toEqual(["c1", "c2"]);
    expect(parameters.additionalProperties).toBe(false);
    expect(parameters.properties.c1?.properties.points).toEqual({
      type: "number",
      enum: [5, 2.5, 0],
    });
    expect(parameters.properties.c2?.properties.points).toEqual({
      type: "number",
    });
    // Strict mode needs every property listed in `required`.
    expect(parameters.properties.c1?.required).toEqual(["comment", "points"]);
  });

  it("lists a points value two ratings share once", () => {
    const rubric: CanvasRubric = {
      ...RUBRIC,
      criteria: [
        {
          ...RUBRIC.criteria[0],
          ratings: [
            { name: "A", description: "", points: 1 },
            { name: "B", description: "", points: 1 },
          ],
        } as CanvasRubric["criteria"][number],
      ],
    };
    expect(
      scoreToolParameters(rubric).properties.c1?.properties.points
    ).toEqual({ type: "number", enum: [1] });
  });
});

describe("rubricSource", () => {
  it("writes each criterion's id, ceiling and scoring rule", () => {
    const source = rubricSource(RUBRIC);
    expect(source).toContain(
      '<criterion id="c1" max_points="5" scoring="ratings">'
    );
    expect(source).toContain(
      '<criterion id="c2" max_points="5" scoring="range">'
    );
    expect(source).toContain(
      '<rating points="2.5">\n<name>Partial</name>\n</rating>'
    );
  });

  it("gives each rating of a range criterion its Canvas band, in any order", () => {
    const rubric: CanvasRubric = {
      ...RUBRIC,
      criteria: [
        {
          ...RUBRIC.criteria[1],
          maxPoints: 15,
          ratings: [
            { name: "Meets", description: "", points: 12 },
            { name: "Exceeds", description: "", points: 15 },
            { name: "Does Not Meet", description: "", points: 3 },
          ],
        } as CanvasRubric["criteria"][number],
      ],
    };
    const source = rubricSource(rubric);
    expect(source).toContain(
      '<rating points="15" band="more than 12, up to 15">'
    );
    expect(source).toContain(
      '<rating points="12" band="more than 3, up to 12">'
    );
    expect(source).toContain('<rating points="3" band="0 to 3">');
  });

  it("writes a band of 0 for a range rating worth nothing", () => {
    expect(rubricSource(RUBRIC)).toContain('<rating points="0" band="0">');
  });

  // A small pool so ratings often tie, and hundredths as the parser rounds them.
  const ratingPoints = fc.oneof(
    fc.constantFrom(0, 3, 12, 15),
    fc.integer({ max: 100_000, min: 0 }).map((hundredths) => hundredths / 100)
  );

  test.prop([
    fc.array(ratingPoints, { maxLength: MAX_CRITERION_RATINGS, minLength: 1 }),
  ])(
    "splits 0 to max_points among a range criterion's ratings, with no gap or overlap",
    (points) => {
      const maxPoints = Math.max(...points);
      const rubric: CanvasRubric = {
        ...RUBRIC,
        criteria: [
          {
            ...RUBRIC.criteria[1],
            maxPoints,
            ratings: points.map((value) => ({
              name: "R",
              description: "",
              points: value,
            })),
          } as CanvasRubric["criteria"][number],
        ],
      };
      const tops = [...new Set(points)].sort((a, b) => a - b);
      const bandOf = (top: number, i: number) => {
        if (i > 0) {
          return `more than ${tops[i - 1]}, up to ${top}`;
        }
        return top === 0 ? "0" : `0 to ${top}`;
      };
      const expected = new Map(tops.map((top, i) => [top, bandOf(top, i)]));
      const ratingTags = tagsIn(rubricSource(rubric)).filter((tag) =>
        tag.startsWith("<rating")
      );
      expect(ratingTags).toEqual(
        points.map(
          (value) => `<rating points="${value}" band="${expected.get(value)}">`
        )
      );
      expect(tops.at(-1)).toBe(maxPoints);
    }
  );

  const rubricText = tagBreakingText([
    "</rubric>",
    "</criterion>",
    "</name>",
    "</description>",
    "<rating>",
  ]);

  test.prop([rubricText, rubricText, rubricText])(
    "writes exactly its own tags, whatever the rubric text holds",
    (name, criterionName, description) => {
      const rubric: CanvasRubric = {
        ...RUBRIC,
        name,
        criteria: [
          {
            ...RUBRIC.criteria[1],
            name: criterionName,
            description,
          } as CanvasRubric["criteria"][number],
        ],
      };
      const source = rubricSource(rubric);
      expect(strayBrackets(source)).toBe(0);
      expect(tagsIn(source)).toEqual([
        "<rubric>",
        "<rubric_name>",
        "</rubric_name>",
        '<criterion id="c2" max_points="5" scoring="range">',
        "<name>",
        "</name>",
        ...(description ? ["<description>", "</description>"] : []),
        '<rating points="5" band="more than 0, up to 5">',
        "<name>",
        "</name>",
        "</rating>",
        '<rating points="0" band="0">',
        "<name>",
        "</name>",
        "</rating>",
        "</criterion>",
        "</rubric>",
      ]);
    }
  );
});

describe("firstPassSource", () => {
  test.prop([tagBreakingText(["</score>", "</first_pass>"])])(
    "escapes the first pass's comments, which are model output about the PDF",
    (comment) => {
      const source = firstPassSource([
        { criterionId: "c1", points: 2.5, comment },
      ]);
      expect(strayBrackets(source)).toBe(0);
      expect(tagsIn(source)).toEqual([
        "<first_pass>",
        '<score criterion="c1" points="2.5">',
        "</score>",
        "</first_pass>",
      ]);
    }
  );
});

describe("parseScores", () => {
  it("returns one score per criterion, in rubric order, range points rounded", () => {
    expect(parseScores(toolResponse(GOOD), RUBRIC)).toEqual([
      { criterionId: "c1", points: 2.5, comment: "No hardware model." },
      {
        criterionId: "c2",
        points: 3.33,
        comment: "Table covers two of three algorithms.",
      },
    ]);
  });

  it.each([
    ["a missing criterion", { c1: GOOD.c1 }],
    ["points no rating gives", { ...GOOD, c1: { comment: "x", points: 3 } }],
    [
      "range points over the ceiling",
      { ...GOOD, c2: { comment: "x", points: 6 } },
    ],
    ["negative range points", { ...GOOD, c2: { comment: "x", points: -1 } }],
    ["a blank comment", { ...GOOD, c1: { comment: "  ", points: 5 } }],
    [
      "a comment the review would refuse",
      {
        ...GOOD,
        c1: { comment: "x".repeat(MAX_SCORE_COMMENT_LENGTH + 1), points: 5 },
      },
    ],
  ])("refuses %s", (_, input) => {
    expect(() => parseScores(toolResponse(input), RUBRIC)).toThrow(
      "Couldn't grade this submission"
    );
  });

  it("names a truncated answer rather than calling it a refusal", () => {
    expect(() => parseScores(toolResponse(GOOD, "incomplete"), RUBRIC)).toThrow(
      "ran out of room"
    );
  });

  it("refuses a response with no tool call", () => {
    expect(() =>
      parseScores({ status: "completed", output: [] }, RUBRIC)
    ).toThrow("Couldn't grade this submission");
  });
});

describe("runRubricGrade", () => {
  it("sends the PDF as a file under a fixed name, with the strict tool forced", async () => {
    const invoke = vi.fn(async (_body: Record<string, unknown>) =>
      toolResponse(GOOD)
    );
    const run = await runRubricGrade(
      RUBRIC,
      "JVBERi0=",
      { model: "openai.gpt-6.2-sol", effort: "high" },
      invoke
    );
    expect(run).toMatchObject({
      called: true,
      outcome: "ok",
      model: "openai.gpt-6.2-sol",
      reasoningEffort: "high",
      usage: { inputTokens: 2000, outputTokens: 300, reasoningTokens: 100 },
      result: { model: "openai.gpt-6.2-sol", effort: "high", total: 5.83 },
    });
    const body = invoke.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(body).toMatchObject({
      model: "openai.gpt-6.2-sol",
      instructions: GRADE_INSTRUCTIONS,
      store: false,
      reasoning: { effort: "high" },
      tool_choice: { type: "function", name: SCORE_TOOL_NAME },
      tools: [{ name: SCORE_TOOL_NAME, strict: true }],
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: rubricSource(RUBRIC) },
            {
              type: "input_file",
              filename: "submission.pdf",
              file_data: "data:application/pdf;base64,JVBERi0=",
            },
          ],
        },
      ],
    });
  });

  it("reports a failed call with a fixed message and logs the real one", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = await runRubricGrade(
      RUBRIC,
      "JVBERi0=",
      { model: "openai.gpt-6-luna", effort: "medium" },
      () =>
        Promise.reject(new Error("Bedrock Mantle returned 400: secret detail"))
    );
    expect(run).toMatchObject({
      called: true,
      outcome: "failed",
      error: "Couldn't grade this submission, please try again.",
      result: null,
    });
    expect(String(error.mock.calls[0]?.[0])).toBe("Rubric test call failed");
    error.mockRestore();
  });

  it("records a truncated answer as truncated, with its tokens", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = await runRubricGrade(
      RUBRIC,
      "JVBERi0=",
      { model: "openai.gpt-6-luna", effort: "medium" },
      () => Promise.resolve(toolResponse(GOOD, "incomplete"))
    );
    expect(run.outcome).toBe("truncated");
    expect(run.usage?.inputTokens).toBe(2000);
    expect(run.error).toContain("ran out of room");
    error.mockRestore();
  });
});

describe("runRubricReview", () => {
  it("runs on the review model and effort picked, with the first pass beside the rubric", async () => {
    const invoke = vi.fn(async (_body: Record<string, unknown>) =>
      toolResponse(GOOD)
    );
    const firstPass = [
      { criterionId: "c1", points: 5, comment: "Fine." },
      { criterionId: "c2", points: 5, comment: "Fine." },
    ];
    const run = await runRubricReview(
      RUBRIC,
      "JVBERi0=",
      firstPass,
      { model: "openai.gpt-6.1-terra", effort: "low" },
      invoke
    );
    expect(run).toMatchObject({
      model: "openai.gpt-6.1-terra",
      reasoningEffort: "low",
    });
    const body = invoke.mock.calls[0]?.[0] as unknown as {
      input: [{ content: [{ text: string }] }];
      instructions: string;
      model: string;
      reasoning: { effort: string };
    };
    expect(body.model).toBe("openai.gpt-6.1-terra");
    expect(body.reasoning.effort).toBe("low");
    expect(body.instructions).toBe(REVIEW_INSTRUCTIONS);
    expect(body.input[0].content[0].text).toBe(
      `${rubricSource(RUBRIC)}\n\n${firstPassSource(firstPass)}`
    );
  });
});
