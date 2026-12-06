import { createServerFn } from "@tanstack/react-start";

function expectFormData(data: unknown): FormData {
  if (!(data instanceof FormData)) {
    throw new Error("Expected FormData");
  }
  return data;
}

export const gradeRubricSubmission = createServerFn({ method: "POST" })
  .validator((data: unknown) => expectFormData(data))
  .handler(async ({ data }) => {
    const { gradeRubricSubmissionForCurrentUser } = await import(
      "./_internal/rubric-test"
    );
    return gradeRubricSubmissionForCurrentUser(data);
  });

export const reviewRubricGrade = createServerFn({ method: "POST" })
  .validator((data: unknown) => expectFormData(data))
  .handler(async ({ data }) => {
    const { reviewRubricGradeForCurrentUser } = await import(
      "./_internal/rubric-test"
    );
    return reviewRubricGradeForCurrentUser(data);
  });

export const generateCannedComments = createServerFn({ method: "POST" })
  .validator((data: unknown) => expectFormData(data))
  .handler(async ({ data }) => {
    const { generateCannedCommentsForCurrentUser } = await import(
      "./_internal/rubric-test"
    );
    return generateCannedCommentsForCurrentUser(data);
  });
