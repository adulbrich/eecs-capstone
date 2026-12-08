import { readFileSync } from "node:fs";
import { fc, test } from "@fast-check/vitest";
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import {
  CANVAS_RUBRIC_TEMPLATE,
  MAX_CRITERION_RATINGS,
  MAX_RUBRIC_CRITERIA,
  parseCanvasRubricCsv,
} from "#/lib/canvas-rubric";

/**
 * Written to the layout of Canvas's `generate_rubrics_csv`: an unnumbered
 * Rating Name, Rating Description, Rating Points triple per rating, Ruby
 * floats for points, `false` or nothing for Enable Range, and a row that
 * stops after its last rating when another criterion has more.
 */
const EXPORT = readFileSync(
  new URL("fixtures/canvas-rubric-export.csv", import.meta.url),
  "utf8"
);

const HEADER =
  "Rubric Name,Criteria Name,Criteria Description,Criteria Enable Range,Rating Name,Rating Description,Rating Points,Rating Name,Rating Description,Rating Points";

describe("parseCanvasRubricCsv", () => {
  it("reads the template the rubric test page offers", () => {
    const [rubric, ...rest] = parseCanvasRubricCsv(CANVAS_RUBRIC_TEMPLATE);
    expect(rest).toEqual([]);
    expect(rubric?.name).toBe("Project Report");
    expect(
      rubric?.criteria.map((criterion) => [
        criterion.name,
        criterion.useRange,
        criterion.ratings.length,
      ])
    ).toEqual([
      ["Problem statement", false, 3],
      ["Evaluation", true, 3],
      ["Writing", false, 2],
    ]);
    expect(rubric?.pointsPossible).toBe(20);
  });

  it("reads every rubric in a Canvas export, in file order", () => {
    const rubrics = parseCanvasRubricCsv(EXPORT);
    expect(rubrics.map((rubric) => rubric.name)).toEqual([
      "Lab 3 Report",
      "Peer Review",
    ]);
    const [lab] = rubrics;
    expect(lab?.criteria.map((criterion) => criterion.id)).toEqual([
      "c1",
      "c2",
      "c3",
      "c4",
    ]);
    expect(lab?.pointsPossible).toBe(20);
    expect(rubrics[1]?.criteria[0]?.id).toBe("c1");
  });

  it("reads a criterion's ratings, description and range", () => {
    const [lab] = parseCanvasRubricCsv(EXPORT);
    expect(lab?.criteria[1]).toEqual({
      id: "c2",
      name: "Method",
      description:
        "Reproducible: hardware, repetitions and the statistic reported.",
      useRange: false,
      maxPoints: 5,
      ratings: [
        {
          name: "Full Marks",
          description: "Hardware model, repetitions and statistic, all given.",
          points: 5,
        },
        { name: "Partial", description: "Two of the three.", points: 2.5 },
        { name: "No Marks", description: "", points: 0 },
      ],
    });
    expect(lab?.criteria[2]?.useRange).toBe(true);
    // Canvas writes nothing for a criterion with no range setting.
    expect(lab?.criteria[3]?.useRange).toBe(false);
  });

  it("keeps a quoted line break inside a description", () => {
    const [lab] = parseCanvasRubricCsv(EXPORT);
    expect(lab?.criteria[3]?.description).toBe(
      "Summarizes findings in a section of its own,\nseparate from the discussion."
    );
  });

  it("drops the blank rating slots of a row with fewer ratings", () => {
    const [lab] = parseCanvasRubricCsv(EXPORT);
    expect(lab?.criteria[2]?.ratings).toHaveLength(2);
  });

  it("reads past a byte order mark and a comma decimal", () => {
    const [rubric] = parseCanvasRubricCsv(
      `\u{FEFF}${HEADER}\nR,Only,,false,Half,,"2,5",None,,0`
    );
    expect(rubric?.criteria[0]?.maxPoints).toBe(2.5);
  });

  it("finds columns by header, so reordered columns still read", () => {
    const [rubric] = parseCanvasRubricCsv(
      "Rating Points,Rating Name,Criteria Name,Rubric Name\n4,Good,Clarity,R"
    );
    expect(rubric?.criteria[0]).toMatchObject({
      name: "Clarity",
      maxPoints: 4,
      ratings: [{ name: "Good", points: 4 }],
    });
  });

  it("reads short rows whose prose holds semicolons as comma-separated", () => {
    const [lab] = parseCanvasRubricCsv(
      `${HEADER}\nLab,Method,"Clear; concise; cited.",false,Full,"Hardware; repetitions.",5.0\nLab,Table,"Clear; concise; cited.",false,Full,"Rows; columns.",5.0,None,,0.0`
    );
    expect(lab?.criteria.map((criterion) => criterion.name)).toEqual([
      "Method",
      "Table",
    ]);
  });

  it.each([
    ["an empty file", "", "The rubric file is empty."],
    [
      "a file that is not a rubric export",
      "Name,Email\nA,a@example.com",
      "This is not a Canvas rubric export.",
    ],
    [
      "a header with no criteria",
      HEADER,
      "The rubric file has a header but no criteria.",
    ],
    [
      "a criterion with no name",
      `${HEADER}\nR,,,false,Full,,5`,
      "Row 2 has no criterion name.",
    ],
    [
      "a criterion with no ratings",
      `${HEADER}\nR,Clarity,,false`,
      "Row 2 (Clarity) has no ratings.",
    ],
    [
      "points that are not a number",
      `${HEADER}\nR,Clarity,,false,Full,,five`,
      'rating "Full" has no usable points',
    ],
    [
      "negative points",
      `${HEADER}\nR,Clarity,,false,Full,,-1`,
      'rating "Full" has no usable points',
    ],
    [
      "a points total too large to add",
      `${HEADER}\nR,A,,false,Full,,1e306\nR,B,,false,Full,,1e306`,
      '"R" is worth more points than this page can add.',
    ],
    [
      "points too large to round",
      `${HEADER}\nR,Clarity,,false,Full,,2e306`,
      'rating "Full" has no usable points',
    ],
    [
      "a quote that never closes",
      `${HEADER}\nR,Clarity,"Open,false,Full,,5`,
      "a quote that never closes",
    ],
    [
      "a row with cells past the header",
      `${HEADER}\nR,Clarity,,false,Full,,5,Half,,2,Extra,,1`,
      "Row 2 (Clarity) runs past the header's last column.",
    ],
    [
      "a missing rating description column",
      "Rubric Name,Criteria Name,Rating Name,Rating Description,Rating Points,Rating Name,Rating Points\nR,Clarity,Full,,5,Half,2",
      "This is not a Canvas rubric export.",
    ],
  ])("refuses %s", (_, text, message) => {
    expect(() => parseCanvasRubricCsv(text)).toThrow(message);
  });

  it("refuses more criteria than one grading call takes", () => {
    const rows = Array.from(
      { length: MAX_RUBRIC_CRITERIA + 1 },
      (_, i) => `R,C${i},,false,Full,,1`
    );
    expect(() => parseCanvasRubricCsv([HEADER, ...rows].join("\n"))).toThrow(
      `"R" has ${MAX_RUBRIC_CRITERIA + 1} criteria`
    );
  });

  it("refuses an export with more rating columns than one criterion takes", () => {
    const count = MAX_CRITERION_RATINGS + 1;
    const header = [
      "Rubric Name,Criteria Name",
      ...Array.from({ length: count }, () => "Rating Name,Rating Points"),
    ].join(",");
    // One rating on the row: the header alone is refused.
    const row = "R,Clarity,Full,1";
    expect(() => parseCanvasRubricCsv(`${header}\n${row}`)).toThrow(
      `has ${count} ratings`
    );
  });
});

describe("the rubric template", () => {
  const template = parseCanvasRubricCsv(CANVAS_RUBRIC_TEMPLATE);
  const cells = Papa.parse<string[]>(CANVAS_RUBRIC_TEMPLATE, {
    delimiter: ",",
  }).data;

  it("is worth its top rating on every criterion", () => {
    for (const criterion of template[0]?.criteria ?? []) {
      expect(criterion.maxPoints).toBe(
        Math.max(...criterion.ratings.map((rating) => rating.points))
      );
    }
  });

  test.prop([
    fc.boolean(),
    fc.constantFrom("\r\n", "\n"),
    fc.boolean(),
    fc.nat({ max: 3 }),
  ])(
    "reads the same after a spreadsheet writes it back",
    (quotes, newline, bom, blankLines) => {
      const text =
        (bom ? "\u{FEFF}" : "") +
        Papa.unparse(cells, { quotes, newline }) +
        newline.repeat(blankLines);
      expect(parseCanvasRubricCsv(text)).toEqual(template);
    }
  );
});
