import Papa from "papaparse";

/**
 * A rubric as Canvas exports it from the Rubrics page (Download CSV). The
 * layout is read from Canvas's own `generate_rubrics_csv` and
 * `RubricCSVImporter`: a header of `Rubric Name, Criteria Name, Criteria
 * Description, Criteria Enable Range`, then `Rating Name, Rating
 * Description, Rating Points` repeated once per rating, unnumbered. One row is
 * one criterion, and one file can hold several rubrics, told apart by name.
 * Columns are found by header the way the importer finds them, so a
 * hand-edited file with reordered columns still reads.
 */

export interface RubricRating {
  description: string;
  name: string;
  points: number;
}

export interface RubricCriterion {
  description: string;
  /**
   * `c1`, `c2`, ... in file order. The grading tool keys its answer by these,
   * so a criterion name never has to survive the trip through the model.
   */
  id: string;
  maxPoints: number;
  name: string;
  ratings: RubricRating[];
  /**
   * Canvas's "Enable Range": a score anywhere from 0 to the top rating, rather
   * than exactly one rating's points. Each rating then covers a band, from its
   * points down to just above the next lower rating's points.
   */
  useRange: boolean;
}

export interface CanvasRubric {
  criteria: RubricCriterion[];
  name: string;
  pointsPossible: number;
}

/**
 * Bounds on what one file may ask of a grading call. Each criterion is a
 * required property of the tool schema and a block of the prompt, so these
 * cap the prompt and the schema, not just the file.
 */
export const MAX_RUBRIC_CRITERIA = 40;
export const MAX_CRITERION_RATINGS = 12;

const BOM = /^\u{FEFF}/u;

function cell(row: string[], index: number | undefined): string {
  return index === undefined ? "" : (row[index] ?? "").trim();
}

function roundPoints(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Canvas writes points as a Ruby float (`5.0`), and its importer reads a comma
 * as a decimal point, so `2,5` is two and a half here as well.
 */
function parsePoints(text: string): number | null {
  if (!text) {
    return null;
  }
  // Checked after rounding: its `* 100` overflows a value near the largest
  // double to Infinity.
  const value = roundPoints(Number(text.replace(",", ".")));
  return Number.isFinite(value) ? value : null;
}

interface Columns {
  criterionDescription: number | undefined;
  criterionName: number;
  enableRange: number | undefined;
  ratingDescriptions: number[];
  ratingNames: number[];
  ratingPoints: number[];
  rubricName: number;
}

function findColumns(header: string[]): Columns {
  const names = header.map((name) => name.trim().toLowerCase());
  const exact = (name: string) => {
    const index = names.indexOf(name);
    return index === -1 ? undefined : index;
  };
  const containing = (part: string) =>
    names.flatMap((name, index) => (name.includes(part) ? [index] : []));
  const rubricName = exact("rubric name");
  const criterionName = exact("criteria name");
  const ratingNames = containing("rating name");
  const ratingPoints = containing("rating points");
  const ratingDescriptions = containing("rating description");
  if (
    rubricName === undefined ||
    criterionName === undefined ||
    ratingNames.length === 0 ||
    ratingPoints.length !== ratingNames.length ||
    ![0, ratingNames.length].includes(ratingDescriptions.length)
  ) {
    throw new Error(
      "This is not a Canvas rubric export. Download it from the course's Rubrics page: its header starts Rubric Name, Criteria Name, Criteria Description."
    );
  }
  // Canvas sizes the rating columns to the criterion with the most ratings,
  // so the header alone bounds the work every row costs.
  if (ratingNames.length > MAX_CRITERION_RATINGS) {
    throw new Error(
      `A criterion in this export has ${ratingNames.length} ratings; the most this page grades is ${MAX_CRITERION_RATINGS}.`
    );
  }
  return {
    rubricName,
    criterionName,
    criterionDescription: exact("criteria description"),
    enableRange: exact("criteria enable range"),
    ratingNames,
    ratingDescriptions,
    ratingPoints,
  };
}

function parseRatings(
  row: string[],
  columns: Columns,
  where: string
): RubricRating[] {
  const ratings: RubricRating[] = [];
  columns.ratingNames.forEach((nameIndex, i) => {
    const name = cell(row, nameIndex);
    const pointsText = cell(row, columns.ratingPoints[i]);
    // The export stops a row after its last rating, and a shorter row in a
    // file sized for a longer one leaves the rest blank.
    if (!(name || pointsText)) {
      return;
    }
    const points = parsePoints(pointsText);
    if (points === null || points < 0) {
      throw new Error(
        `${where}: rating "${name || i + 1}" has no usable points ("${pointsText}").`
      );
    }
    ratings.push({
      name: name || `${points} points`,
      description: cell(row, columns.ratingDescriptions[i]),
      points,
    });
  });
  return ratings;
}

/**
 * What the page offers to download when staff have no Canvas export to hand:
 * Canvas's own header with three rating slots, one ranged criterion and one
 * that stops after two ratings, so each way a row can end is shown once.
 */
export const CANVAS_RUBRIC_TEMPLATE = [
  "Rubric Name,Criteria Name,Criteria Description,Criteria Enable Range,Rating Name,Rating Description,Rating Points,Rating Name,Rating Description,Rating Points,Rating Name,Rating Description,Rating Points",
  "Project Report,Problem statement,States the problem and who has it.,false,Full Marks,Names the problem and its users.,5,Partial,Names the problem but not its users.,3,No Marks,,0",
  "Project Report,Evaluation,Measures the result against the stated goal.,true,Full Marks,Measured against the goal with numbers.,10,Partial,Measured without numbers.,5,No Marks,,0",
  "Project Report,Writing,Clear and organized.,false,Full Marks,,5,No Marks,,0",
].join("\n");

/**
 * Every rubric in the file, in file order. Throws with a message for the
 * person who uploaded it: a file that half-reads would grade against a rubric
 * nobody wrote.
 */
export function parseCanvasRubricCsv(text: string): CanvasRubric[] {
  // Canvas writes commas. Left to guess, Papa can pick ";" when the prose
  // holds semicolons and the rows are short.
  const parsed = Papa.parse<string[]>(text.replace(BOM, ""), {
    delimiter: ",",
    skipEmptyLines: "greedy",
  });
  if (parsed.errors.some((error) => error.type === "Quotes")) {
    throw new Error(
      "The rubric file has a quote that never closes. Download it from Canvas again."
    );
  }
  const [header, ...rows] = parsed.data;
  if (!header) {
    throw new Error("The rubric file is empty.");
  }
  const columns = findColumns(header);
  const rubrics = new Map<string, RubricCriterion[]>();
  rows.forEach((row, index) => {
    const where = `Row ${index + 2}`;
    const rubricName = cell(row, columns.rubricName) || "Untitled rubric";
    const name = cell(row, columns.criterionName);
    if (!name) {
      throw new Error(`${where} has no criterion name.`);
    }
    if (row.slice(header.length).some((extra) => extra.trim())) {
      throw new Error(`${where} (${name}) runs past the header's last column.`);
    }
    const ratings = parseRatings(row, columns, `${where} (${name})`);
    if (ratings.length === 0) {
      throw new Error(`${where} (${name}) has no ratings.`);
    }
    const criteria = rubrics.get(rubricName) ?? [];
    criteria.push({
      id: `c${criteria.length + 1}`,
      name,
      description: cell(row, columns.criterionDescription),
      useRange: ["true", "1"].includes(
        cell(row, columns.enableRange).toLowerCase()
      ),
      ratings,
      maxPoints: Math.max(...ratings.map((rating) => rating.points)),
    });
    rubrics.set(rubricName, criteria);
  });
  if (rubrics.size === 0) {
    throw new Error("The rubric file has a header but no criteria.");
  }
  return [...rubrics].map(([name, criteria]) => {
    if (criteria.length > MAX_RUBRIC_CRITERIA) {
      throw new Error(
        `"${name}" has ${criteria.length} criteria; the most this page grades is ${MAX_RUBRIC_CRITERIA}.`
      );
    }
    const pointsPossible = roundPoints(
      criteria.reduce((sum, criterion) => sum + criterion.maxPoints, 0)
    );
    if (!Number.isFinite(pointsPossible)) {
      throw new Error(`"${name}" is worth more points than this page can add.`);
    }
    return { name, criteria, pointsPossible };
  });
}
