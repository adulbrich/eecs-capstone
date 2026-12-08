import { fc, test } from "@fast-check/vitest";
import { describe, expect, it, vi } from "vitest";
import type { MantleResponse } from "#/lib/_internal/bedrock-mantle";
import type { CannedCommentSet } from "#/lib/canned-comments";
import {
  GENERATED_CANNED_COMMENTS,
  MAX_CANNED_COMMENT_LENGTH,
  normalizeCannedComment,
} from "#/lib/canned-comments";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import { MAX_CRITERION_RATINGS } from "#/lib/canvas-rubric";
import {
  MAX_PICK_WHERE_LENGTH,
  MAX_SCORE_COMMENT_LENGTH,
} from "#/lib/rubric-test";
import {
  isWellFormed,
  strayBrackets,
  tagBreakingText,
  tagsIn,
  trickyTextAcross,
} from "#/test/shared/arbitraries";
import {
  CANNED_INSTRUCTIONS,
  CANNED_TOOL_NAME,
  cannedToolParameters,
  firstPassSource,
  GRADE_INSTRUCTIONS,
  gradeInstructions,
  parseGeneratedComments,
  parseScores,
  REVIEW_INSTRUCTIONS,
  reviewInstructions,
  rubricSource,
  runCannedCommentGeneration,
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
    "splits 0 to the top points among a range criterion's points values, tied ratings sharing a band",
    (points) => {
      const rubric: CanvasRubric = {
        ...RUBRIC,
        criteria: [
          {
            ...RUBRIC.criteria[1],
            maxPoints: Math.max(...points),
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
        { criterionId: "c1", points: 2.5, canned: [], comment },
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
      {
        criterionId: "c1",
        points: 2.5,
        canned: [],
        comment: "No hardware model.",
      },
      {
        criterionId: "c2",
        points: 3.33,
        canned: [],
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
      null,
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
      null,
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
      null,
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
      { criterionId: "c1", points: 5, canned: [], comment: "Fine." },
      { criterionId: "c2", points: 5, canned: [], comment: "Fine." },
    ];
    const run = await runRubricReview(
      RUBRIC,
      "JVBERi0=",
      firstPass,
      { model: "openai.gpt-6.1-terra", effort: "low" },
      null,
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

const SET: CannedCommentSet = {
  mode: "mixed",
  comments: { c1: ["No hardware model.", "No repetitions."] },
};
const CANNED_ONLY: CannedCommentSet = { ...SET, mode: "canned-only" };

describe("with canned comments", () => {
  it("sends exactly today's instructions, rubric and schema with no set", () => {
    expect(gradeInstructions(null)).toBe(GRADE_INSTRUCTIONS);
    expect(reviewInstructions(null)).toBe(REVIEW_INSTRUCTIONS);
    expect(rubricSource(RUBRIC, null)).toBe(rubricSource(RUBRIC));
    expect(scoreToolParameters(RUBRIC, null)).toEqual(
      scoreToolParameters(RUBRIC)
    );
    expect(firstPassSource([], null)).toBe(firstPassSource([]));
  });

  it("holds both passes to a fair instructor's reading, set or not", () => {
    for (const instructions of [
      GRADE_INSTRUCTIONS,
      REVIEW_INSTRUCTIONS,
      gradeInstructions(SET),
      reviewInstructions(CANNED_ONLY),
    ]) {
      expect(instructions).toContain(
        "a shortfall counts only when a fair instructor would take points for it"
      );
    }
  });

  it("adds the pick rule after the scoring rules, own words by mode", () => {
    const mixed = gradeInstructions(SET);
    const only = gradeInstructions(CANNED_ONLY);
    for (const instructions of [mixed, only]) {
      expect(instructions).toContain(
        "a miss you cannot point to, or one a fair instructor would let pass, does not count"
      );
      expect(instructions).toContain(
        "Respond only by calling the record_rubric_scores tool"
      );
    }
    expect(mixed).toContain('Write "comment" only for a miss');
    expect(only).not.toContain('Write "comment" only for a miss');
    expect(reviewInstructions(SET)).toContain(
      "Keep a pick only when that place shows a miss a fair instructor would take points for, drop one that holds only on a literal reading"
    );
    expect(gradeInstructions(SET)).not.toContain("Keep a pick");
  });

  it("lists a criterion's comments under it by id, and only its own", () => {
    const source = rubricSource(RUBRIC, SET);
    expect(source).toContain(
      '<canned_comment id="c1-1">No hardware model.</canned_comment>\n<canned_comment id="c1-2">No repetitions.</canned_comment>\n</criterion>'
    );
    expect(source.match(/<canned_comment /gu)).toHaveLength(2);
  });

  test.prop([tagBreakingText(["</canned_comment>", "</criterion>"])])(
    "escapes a canned comment, which is staff's text",
    (comment) => {
      const source = rubricSource(RUBRIC, {
        mode: "mixed",
        comments: { c1: [comment] },
      });
      expect(strayBrackets(source)).toBe(0);
      expect(tagsIn(source)).toContain('<canned_comment id="c1-1">');
    }
  );

  it("picks from a closed list where a criterion has comments, each with its place", () => {
    const mixed = scoreToolParameters(RUBRIC, SET).properties;
    expect(mixed.c1).toMatchObject({
      required: ["canned", "comment", "points"],
      properties: {
        canned: {
          type: "array",
          maxItems: 2,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "where"],
            properties: {
              id: { type: "string", enum: ["c1-1", "c1-2"] },
              where: { type: "string" },
            },
          },
        },
      },
    });
    expect(mixed.c2).toEqual(scoreToolParameters(RUBRIC).properties.c2);
    const only = scoreToolParameters(RUBRIC, CANNED_ONLY).properties.c1;
    expect(only.required).toEqual(["canned", "points"]);
    expect(only.properties).not.toHaveProperty("comment");
  });

  it("turns picks into text in the set's order, a repeat once with its first place", () => {
    const scores = parseScores(
      toolResponse({
        ...GOOD,
        c1: {
          canned: [
            { id: "c1-2", where: " Table 2,\n run 3 " },
            { id: "c1-1", where: "" },
            { id: "c1-2", where: "Table 3" },
          ],
          comment: " ",
          points: 2.5,
        },
      }),
      RUBRIC,
      SET
    );
    expect(scores[0]).toEqual({
      criterionId: "c1",
      points: 2.5,
      canned: [
        { comment: "No hardware model.", where: "" },
        { comment: "No repetitions.", where: "Table 2, run 3" },
      ],
      comment: "",
    });
    expect(scores[1]?.canned).toEqual([]);
  });

  it("writes no words for a criterion graded canned-only", () => {
    const scores = parseScores(
      toolResponse({ ...GOOD, c1: { canned: [], points: 5 } }),
      RUBRIC,
      CANNED_ONLY
    );
    expect(scores[0]).toMatchObject({ canned: [], comment: "" });
  });

  it.each([
    [
      "an id not in the set",
      { canned: [{ id: "c1-3", where: "p. 1" }], comment: "", points: 5 },
    ],
    [
      "another criterion's id",
      { canned: [{ id: "c2-1", where: "p. 1" }], comment: "", points: 5 },
    ],
    ["a bare id", { canned: ["c1-1"], comment: "", points: 5 }],
    ["no picks at all", { comment: "", points: 5 }],
  ])("refuses %s", (_, c1) => {
    expect(() =>
      parseScores(toolResponse({ ...GOOD, c1 }), RUBRIC, SET)
    ).toThrow("Couldn't grade this submission");
  });

  const placeAtCap = fc.oneof(
    trickyTextAcross(MAX_PICK_WHERE_LENGTH),
    fc.constantFrom(
      "x".repeat(MAX_PICK_WHERE_LENGTH + 1),
      `${"x".repeat(MAX_PICK_WHERE_LENGTH - 1)}\u{1F600}`,
      `${"x".repeat(MAX_PICK_WHERE_LENGTH - 1)} \u{1F600}`,
      "\u{1F600}".repeat(MAX_PICK_WHERE_LENGTH + 1)
    )
  );

  test.prop([placeAtCap])(
    "cuts a place to one well-formed line within the cap, never refusing it",
    (where) => {
      const [pick] =
        parseScores(
          toolResponse({
            ...GOOD,
            c1: { canned: [{ id: "c1-1", where }], comment: "", points: 2.5 },
          }),
          RUBRIC,
          SET
        )[0]?.canned ?? [];
      const place = pick?.where ?? "";
      expect(Array.from(place).length).toBeLessThanOrEqual(
        MAX_PICK_WHERE_LENGTH
      );
      expect(normalizeCannedComment(place)).toBe(place);
      if (isWellFormed(where)) {
        expect(isWellFormed(place)).toBe(true);
      }
    }
  );

  it("gives the review the first pass's picks as ids with their places", () => {
    const source = firstPassSource(
      [
        {
          criterionId: "c1",
          points: 2.5,
          canned: [{ comment: "No repetitions.", where: "Table 2" }],
          comment: "Own words.",
        },
        { criterionId: "c2", points: 5, canned: [], comment: "Fine." },
      ],
      SET
    );
    expect(source).toContain(
      '<score criterion="c1" points="2.5">\n<pick id="c1-2">Table 2</pick>\nOwn words.\n</score>'
    );
    expect(source).toContain('<score criterion="c2" points="5">Fine.</score>');
  });

  test.prop([
    tagBreakingText(["</pick>", "</score>", "</first_pass>"]),
    tagBreakingText(["</score>"]),
  ])(
    "writes only its own tags, whatever a place and the comment hold",
    (where, comment) => {
      const source = firstPassSource(
        [
          {
            criterionId: "c1",
            points: 2.5,
            canned: [{ comment: "No repetitions.", where }],
            comment,
          },
        ],
        SET
      );
      expect(strayBrackets(source)).toBe(0);
      expect(tagsIn(source)).toEqual([
        "<first_pass>",
        '<score criterion="c1" points="2.5">',
        '<pick id="c1-2">',
        "</pick>",
        "</score>",
        "</first_pass>",
      ]);
    }
  );

  it("grades and reviews with the set in the prompt and the schema", async () => {
    const invoke = vi.fn(async (_body: Record<string, unknown>) =>
      toolResponse({
        ...GOOD,
        c1: {
          canned: [{ id: "c1-1", where: "Setup" }],
          comment: "",
          points: 2.5,
        },
      })
    );
    const choice = { model: "openai.gpt-6.2-sol", effort: "high" } as const;
    const graded = await runRubricGrade(
      RUBRIC,
      "JVBERi0=",
      choice,
      SET,
      invoke
    );
    const first = graded.result?.scores ?? [];
    await runRubricReview(RUBRIC, "JVBERi0=", first, choice, SET, invoke);
    const [grade, review] = invoke.mock.calls.map(
      (call) =>
        call[0] as unknown as {
          input: [{ content: [{ text: string }] }];
          instructions: string;
          tools: [{ parameters: unknown }];
        }
    );
    expect(grade?.instructions).toBe(gradeInstructions(SET));
    expect(grade?.input[0].content[0].text).toBe(rubricSource(RUBRIC, SET));
    expect(grade?.tools[0].parameters).toEqual(
      scoreToolParameters(RUBRIC, SET)
    );
    expect(review?.instructions).toBe(reviewInstructions(SET));
    expect(review?.input[0].content[0].text).toContain(
      '<pick id="c1-1">Setup</pick>'
    );
  });
});

function commentResponse(input: unknown, status = "completed"): MantleResponse {
  return {
    status,
    output: [
      {
        type: "function_call",
        name: CANNED_TOOL_NAME,
        arguments: JSON.stringify(input),
      },
    ],
    usage: { input_tokens: 500, output_tokens: 200 },
  };
}

describe("generating canned comments", () => {
  it("asks for a bounded list for every criterion", () => {
    const parameters = cannedToolParameters(RUBRIC);
    expect(parameters.required).toEqual(["c1", "c2"]);
    expect(parameters.properties.c1).toEqual({
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: GENERATED_CANNED_COMMENTS,
    });
  });

  it("keeps the comments staff can use and drops the rest", () => {
    expect(
      parseGeneratedComments(
        commentResponse({
          c1: [
            " No  hardware model. ",
            "No hardware model.",
            "x".repeat(MAX_CANNED_COMMENT_LENGTH + 1),
            "No repetitions.",
          ],
          c2: ["One.", "Two.", "Three.", "Four.", "Five.", "Six.", "Seven."],
        }),
        RUBRIC
      )
    ).toEqual({
      c1: ["No hardware model.", "No repetitions."],
      c2: ["One.", "Two.", "Three.", "Four.", "Five.", "Six."],
    });
  });

  it.each([
    ["no tool call", { status: "completed", output: [] }, "Couldn't write"],
    [
      "nothing usable",
      commentResponse({ c1: [" "], c2: [] }),
      "Couldn't write",
    ],
    [
      "a truncated answer",
      commentResponse({}, "incomplete"),
      "ran out of room",
    ],
  ])("refuses %s", (_, response, message) => {
    expect(() =>
      parseGeneratedComments(response as MantleResponse, RUBRIC)
    ).toThrow(message);
  });

  it("sends the rubric alone, on the model and effort picked", async () => {
    const invoke = vi.fn(async (_body: Record<string, unknown>) =>
      commentResponse({ c1: ["No repetitions."], c2: ["No table."] })
    );
    const run = await runCannedCommentGeneration(
      RUBRIC,
      { model: "openai.gpt-6.2-sol", effort: "low" },
      invoke
    );
    expect(run).toMatchObject({
      outcome: "ok",
      model: "openai.gpt-6.2-sol",
      reasoningEffort: "low",
      result: { c1: ["No repetitions."], c2: ["No table."] },
    });
    const body = invoke.mock.calls[0]?.[0] as unknown as {
      input: [{ content: { type: string; text?: string }[] }];
      instructions: string;
      store: boolean;
      tool_choice: { name: string };
    };
    expect(body.input[0].content).toEqual([
      { type: "input_text", text: rubricSource(RUBRIC) },
    ]);
    expect(body.instructions).toBe(CANNED_INSTRUCTIONS);
    expect(body.tool_choice.name).toBe(CANNED_TOOL_NAME);
    expect(body.store).toBe(false);
  });
});
