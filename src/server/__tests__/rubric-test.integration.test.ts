import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { db } from "#/db";
import { aiReviewUsage, user } from "#/db/schema";
import type { MantleResponse } from "#/lib/_internal/bedrock-mantle";
import { auth } from "#/lib/auth";
import type { UserRole } from "#/lib/vocabularies";
import {
  gradeRubricSubmissionAs,
  reviewRubricGradeAs,
} from "#/server/_internal/rubric-test";
import { SCORE_TOOL_NAME } from "#/server/_internal/rubric-test-core";

async function makeUser(email: string, role: UserRole) {
  await auth.api.createUser({
    body: { email, name: email },
  });
  await db
    .update(user)
    .set({ emailVerified: true, role })
    .where(eq(user.email, email));
  const [u] = await db.select().from(user).where(eq(user.email, email));
  return { id: u.id, role: u.role };
}

const RUBRIC_CSV = readFileSync(
  new URL(
    "../../lib/__tests__/fixtures/canvas-rubric-export.csv",
    import.meta.url
  ),
  "utf8"
);

/** Lab 3 Report: c1 and c2 by rating, c3 a range, c4 by rating. */
const SCORES = {
  c1: { comment: "Names the algorithms and inputs.", points: 5 },
  c2: { comment: "No hardware model.", points: 2.5 },
  c3: { comment: "No complexity table.", points: 0 },
  c4: { comment: "No separate conclusion.", points: 0 },
};

const invoke = vi.fn(
  async (): Promise<MantleResponse> => ({
    status: "completed",
    output: [
      {
        type: "function_call",
        name: SCORE_TOOL_NAME,
        arguments: JSON.stringify(SCORES),
      },
    ],
    usage: { input_tokens: 2000, output_tokens: 300 },
  })
);

function form(fields: Record<string, string | Blob>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }
  return data;
}

const PDF = new File(["%PDF-1.4\n%%EOF\n"], "a.pdf", {
  type: "application/pdf",
});

function gradeForm(overrides: Record<string, string | Blob> = {}) {
  return form({
    rubric: RUBRIC_CSV,
    rubricName: "Lab 3 Report",
    model: "openai.gpt-6.2-sol",
    effort: "medium",
    submission: PDF,
    ...overrides,
  });
}

describe("gradeRubricSubmissionAs", () => {
  it("grades for staff and records one metered row with no limit", async () => {
    const staff = await makeUser("rubric-staff@x.test", "instructor");
    const result = await gradeRubricSubmissionAs(staff, gradeForm(), invoke);
    expect(result).toMatchObject({ model: "openai.gpt-6.2-sol", total: 7.5 });
    const rows = await db
      .select()
      .from(aiReviewUsage)
      .where(eq(aiReviewUsage.userId, staff.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      feature: "rubric-test",
      model: "openai.gpt-6.2-sol",
      reasoningEffort: "medium",
      inputTokens: 2000,
      outcome: "ok",
    });
  });

  it("refuses a non-staff user before any model call", async () => {
    const student = await makeUser("rubric-student@x.test", "user");
    invoke.mockClear();
    await expect(
      gradeRubricSubmissionAs(student, gradeForm(), invoke)
    ).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    ["a model off the list", { model: "openai.gpt-4o" }, ""],
    ["an effort off the list", { effort: "minimal" }, ""],
    [
      "an effort the model refuses",
      { effort: "none" },
      'GPT-6.2 Sol cannot run at effort "none".',
    ],
    ["a rubric not in the file", { rubricName: "Nope" }, "not in the file"],
    [
      "a file that is not a PDF",
      { submission: new File(["hello"], "a.pdf") },
      "not a PDF",
    ],
  ])("refuses %s before any model call", async (_, overrides, message) => {
    const staff = await makeUser(
      `rubric-refuse-${Math.random()}@x.test`,
      "admin"
    );
    invoke.mockClear();
    await expect(
      gradeRubricSubmissionAs(staff, gradeForm(overrides), invoke)
    ).rejects.toThrow(message);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("reviewRubricGradeAs", () => {
  const firstPass = Object.entries(SCORES).map(([criterionId, score]) => ({
    criterionId,
    ...score,
  }));

  it("reviews on the model and effort sent, and meters the second pass too", async () => {
    const staff = await makeUser("rubric-review@x.test", "instructor");
    const result = await reviewRubricGradeAs(
      staff,
      gradeForm({
        model: "openai.gpt-6-luna",
        effort: "none",
        firstPass: JSON.stringify(firstPass),
      }),
      invoke
    );
    expect(result).toMatchObject({
      model: "openai.gpt-6-luna",
      effort: "none",
    });
    const rows = await db
      .select()
      .from(aiReviewUsage)
      .where(eq(aiReviewUsage.userId, staff.id));
    expect(rows.map((row) => [row.model, row.reasoningEffort])).toEqual([
      ["openai.gpt-6-luna", "none"],
    ]);
  });

  it("refuses first-pass scores that do not match the rubric", async () => {
    const staff = await makeUser("rubric-mismatch@x.test", "instructor");
    invoke.mockClear();
    await expect(
      reviewRubricGradeAs(
        staff,
        gradeForm({ firstPass: JSON.stringify(firstPass.slice(1)) }),
        invoke
      )
    ).rejects.toThrow("do not match the rubric");
    expect(invoke).not.toHaveBeenCalled();
  });
});
