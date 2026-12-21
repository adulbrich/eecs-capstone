import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { projectUrlSchema } from "#/lib/project-url";
import { BATCH_TARGETS } from "#/lib/project-workflow";
import { REFERRAL_DETAIL_MAX } from "#/lib/referral";
import {
  TEAMS_SUPPORTED_MAX,
  TEAMS_SUPPORTED_MIN,
} from "#/lib/teams-supported";
import type { ProjectStatus } from "#/lib/vocabularies";
import { PROJECT_STATUSES, REFERRAL_SOURCES } from "#/lib/vocabularies";
import { SEND_EMAIL_FIELD } from "./send-email-field";

const projectInputSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(5000).nullable().optional(),
  problemStatement: z.string().max(5000).nullable().optional(),
  objectives: z.string().max(5000).nullable().optional(),
  minQualifications: z.string().max(2000).nullable().optional(),
  prefQualifications: z.string().max(2000).nullable().optional(),
  url: projectUrlSchema.nullable().optional(),
  contactEmail: z
    .string()
    .email()
    .max(200)
    .nullable()
    .optional()
    .or(z.literal("")),
  contactName: z.string().max(200).nullable().optional(),
  imageUrl: z.string().max(500).nullable().optional().or(z.literal("")),
  licenseRestrictions: z.string().max(1000).nullable().optional(),
  requiresNdaIp: z.boolean().optional(),
  isSponsored: z.boolean().optional(),
  notes: z.string().max(5000).nullable().optional(),
  teamsSupported: z
    .number()
    .int()
    .min(TEAMS_SUPPORTED_MIN)
    .max(TEAMS_SUPPORTED_MAX)
    .optional(),
});

export type ProjectInput = z.infer<typeof projectInputSchema>;

const updateProjectSchema = projectInputSchema.extend({
  id: z.string().uuid(),
});

export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export const mentorshipSchema = z.object({
  id: z.string().uuid(),
  // A string in transit, null only in the column: empty is the form clearing
  // the field, and the impl folds it to null. Same ceiling as contactEmail.
  mentorEmail: z.string().email().max(200).or(z.literal("")),
  ...SEND_EMAIL_FIELD,
});

// The row fields only: the skip rides in `EmailOptions` beside the test seam,
// the way the transition's does, so the sixty test calls that write a row
// need not say `sendEmail: true`.
export type MentorshipInput = Omit<
  z.infer<typeof mentorshipSchema>,
  "sendEmail"
>;

/**
 * How the proposer heard about EECS Capstone (#783): an answer from the list,
 * or none, and an optional line saying who or where. The writer drops the
 * line when there is no answer (`referralFields`).
 */
export const referralSchema = z.object({
  source: z.enum(REFERRAL_SOURCES).nullable(),
  detail: z.string().trim().max(REFERRAL_DETAIL_MAX).nullable(),
});

export type ReferralInput = z.infer<typeof referralSchema>;

export const proposerSchema = z.object({
  id: z.string().uuid(),
  // The link key (ADR-0007). An address links or reassigns; an empty string
  // or null unlinks, and the impl folds both to a null column. Never on
  // ProjectInput: the form cannot carry it and only this endpoint writes it.
  proposerEmail: z.string().email().max(200).nullable().or(z.literal("")),
  // Who proposed the project is a fact about the proposer, so it is saved
  // with the link rather than with mentorship (#336). Required, never
  // defaulted, or a stale client would silently clear it.
  studentProposed: z.boolean(),
  // Optional, unlike the mark: absent means unchanged, so a staff tab loaded
  // before the proposer answered saves the address without clearing the
  // answer (#783).
  referral: referralSchema.optional(),
  ...SEND_EMAIL_FIELD,
});

export type ProposerInput = Omit<z.infer<typeof proposerSchema>, "sendEmail">;

export const programsSchema = z.object({
  id: z.string().uuid(),
  // The whole set, every time. An empty array is the cleared set, which is
  // what retired the empty-string-for-null convention the single picker
  // needed: unchecking every box says the same thing without a sentinel.
  // Never on ProjectInput since #450: the form cannot carry it and only
  // this endpoint writes it.
  programIds: z.array(z.string().uuid()),
  // Whether a team still has room, which staff learn from running bidding and
  // assignment and the proposer usually hears from them (#491). It rides this
  // endpoint rather than getting a writer of its own so the Programs and teams
  // section keeps one Save. Required, never defaulted: an optional flag would
  // let a stale client silently reopen a full team.
  acceptingApplicants: z.boolean(),
  // The one field the proposer and staff both write (#468, ADR-0032): staff
  // need to raise it in the same motion as placing a project in a second
  // program, and the proposer is the only party who knows the capacity in the
  // first place. Same bounds as `projectInputSchema`, and required for the
  // same reason as the flag above.
  teamsSupported: z
    .number()
    .int()
    .min(TEAMS_SUPPORTED_MIN)
    .max(TEAMS_SUPPORTED_MAX),
});

export type ProgramsInput = z.infer<typeof programsSchema>;

const transitionInputSchema = z.object({
  id: z.string().uuid(),
  comment: z.string().max(2000).optional(),
  ...SEND_EMAIL_FIELD,
});

/**
 * The submit's own schema rather than a wider `transitionInputSchema`, which
 * staff transitions share (#783). The referral is optional: a tab loaded
 * before the deploy submits without one, and the server ignores it from
 * anyone the dialog should not have asked.
 */
const submitInputSchema = transitionInputSchema.extend({
  referral: referralSchema.optional(),
});

const idOnlySchema = z.object({ id: z.string().uuid() });

const hardDeleteSchema = z.object({
  id: z.string().uuid(),
  ...SEND_EMAIL_FIELD,
});

export const createProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => projectInputSchema.parse(data))
  .handler(async ({ data }) => {
    const { createProjectForCurrentUser } = await import(
      "./_internal/projects"
    );
    return createProjectForCurrentUser(data);
  });

const duplicateProjectSchema = z.object({
  id: z.string().uuid(),
  ...SEND_EMAIL_FIELD,
});

export const duplicateProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => duplicateProjectSchema.parse(data))
  .handler(async ({ data }) => {
    const { duplicateProjectForCurrentUser } = await import(
      "./_internal/projects"
    );
    return duplicateProjectForCurrentUser(data);
  });

export const updateProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => updateProjectSchema.parse(data))
  .handler(async ({ data }) => {
    const { updateProjectForCurrentUser } = await import(
      "./_internal/projects"
    );
    return updateProjectForCurrentUser(data);
  });

export const updateProjectMentorship = createServerFn({ method: "POST" })
  .validator((data: unknown) => mentorshipSchema.parse(data))
  .handler(async ({ data }) => {
    const { updateProjectMentorshipForCurrentUser } = await import(
      "./_internal/projects"
    );
    return updateProjectMentorshipForCurrentUser(data);
  });

export const updateProjectProposer = createServerFn({ method: "POST" })
  .validator((data: unknown) => proposerSchema.parse(data))
  .handler(async ({ data }) => {
    const { updateProjectProposerForCurrentUser } = await import(
      "./_internal/projects"
    );
    return updateProjectProposerForCurrentUser(data);
  });

export const updateProjectPrograms = createServerFn({ method: "POST" })
  .validator((data: unknown) => programsSchema.parse(data))
  .handler(async ({ data }) => {
    const { updateProjectProgramsForCurrentUser } = await import(
      "./_internal/projects"
    );
    return updateProjectProgramsForCurrentUser(data);
  });

export const submitProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => submitInputSchema.parse(data))
  .handler(async ({ data }) => {
    const { performTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return performTransitionForCurrentUser(
      data.id,
      "submitted",
      data.comment,
      data.sendEmail,
      data.referral
    );
  });

export const returnToDraft = createServerFn({ method: "POST" })
  .validator((data: unknown) => transitionInputSchema.parse(data))
  .handler(async ({ data }) => {
    const { performTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return performTransitionForCurrentUser(
      data.id,
      "draft",
      data.comment,
      data.sendEmail
    );
  });

export const requestChanges = createServerFn({ method: "POST" })
  .validator((data: unknown) => transitionInputSchema.parse(data))
  .handler(async ({ data }) => {
    const { performTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return performTransitionForCurrentUser(
      data.id,
      "changes_requested",
      data.comment,
      data.sendEmail
    );
  });

export const approveProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => transitionInputSchema.parse(data))
  .handler(async ({ data }) => {
    const { performTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return performTransitionForCurrentUser(
      data.id,
      "approved",
      data.comment,
      data.sendEmail
    );
  });

export const publishProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => transitionInputSchema.parse(data))
  .handler(async ({ data }) => {
    const { performTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return performTransitionForCurrentUser(
      data.id,
      "published",
      data.comment,
      data.sendEmail
    );
  });

export const archiveProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => transitionInputSchema.parse(data))
  .handler(async ({ data }) => {
    const { performTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return performTransitionForCurrentUser(
      data.id,
      "archived",
      data.comment,
      data.sendEmail
    );
  });

export const restoreArchived = createServerFn({ method: "POST" })
  .validator((data: unknown) => transitionInputSchema.parse(data))
  .handler(async ({ data }) => {
    const { performTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return performTransitionForCurrentUser(
      data.id,
      "published",
      data.comment,
      data.sendEmail
    );
  });

export const softDeleteProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => idOnlySchema.parse(data))
  .handler(async ({ data }) => {
    const { softDeleteProjectForCurrentUser } = await import(
      "./_internal/projects"
    );
    return softDeleteProjectForCurrentUser(data.id);
  });

export const restoreProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => idOnlySchema.parse(data))
  .handler(async ({ data }) => {
    const { restoreProjectForCurrentUser } = await import(
      "./_internal/projects"
    );
    return restoreProjectForCurrentUser(data.id);
  });

export const hardDeleteProject = createServerFn({ method: "POST" })
  .validator((data: unknown) => hardDeleteSchema.parse(data))
  .handler(async ({ data }) => {
    const { hardDeleteProjectForCurrentUser } = await import(
      "./_internal/projects"
    );
    return hardDeleteProjectForCurrentUser(data.id, data.sendEmail);
  });

const statusTransitionSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(PROJECT_STATUSES),
  comment: z.string().max(2000).optional(),
  ...SEND_EMAIL_FIELD,
});

export const performTransition = createServerFn({ method: "POST" })
  .validator((data: unknown) => statusTransitionSchema.parse(data))
  .handler(async ({ data }) => {
    const { performTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return performTransitionForCurrentUser(
      data.id,
      data.status as ProjectStatus,
      data.comment,
      data.sendEmail
    );
  });

export const forceSetProjectStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) => statusTransitionSchema.parse(data))
  .handler(async ({ data }) => {
    const { forceTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return forceTransitionForCurrentUser(
      data.id,
      data.status as ProjectStatus,
      data.comment,
      data.sendEmail
    );
  });

/**
 * The admin list's batch actions (#889). The ids are the rows the dialog
 * listed as eligible; the target is one of the two batch targets, so no
 * other transition is reachable in batch whatever the client sends.
 */
export const batchTransitionSchema = z.object({
  ids: z.array(z.string().uuid()).nonempty(),
  target: z.enum(BATCH_TARGETS),
  comment: z.string().max(2000).optional(),
});

export const batchTransitionProjects = createServerFn({ method: "POST" })
  .validator((data: unknown) => batchTransitionSchema.parse(data))
  .handler(async ({ data }) => {
    const { batchTransitionForCurrentUser } = await import(
      "./_internal/projects"
    );
    return batchTransitionForCurrentUser(data);
  });
