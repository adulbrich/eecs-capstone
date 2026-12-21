import type { ProjectStatus } from "#/lib/vocabularies";
// `isStaff` and `Viewer` live in `src/lib/viewer.ts`. They answer questions
// about a viewer's role, not about a project, and seven non-project domains
// were importing them through this module. Consumers import them from there
// directly rather than through a re-export here, which Biome forbids as a
// barrel and which the project's no-shims rule would reject anyway.

import type { Viewer } from "./viewer";
import { isStaff } from "./viewer";

/**
 * What every predicate below actually reads. Deliberately not "a project row":
 * a caller that only needs to know whether a viewer may see something should
 * not have to select columns nobody looks at. `notes` used to be here and is
 * now on `ProjectRow`, which is the one shape that reads it, so a listing can
 * run `canSeeProject` without pulling a staff-only column it would then have to
 * remember to drop.
 */
export type VisibleProject = {
  id: string;
  proposerId: string | null;
  status: string;
  deletedAt: Date | null;
} & Record<string, unknown>;

export type VisibleComment = {
  isInternal: boolean | null;
} & Record<string, unknown>;

/**
 * One of the programs a project runs in (#462). The three parts stay
 * separate rather than being pre-joined into a label, because the listings
 * render the course id alone and the detail badge renders both, so both
 * halves have to survive the trip out of SQL.
 *
 * Defined here rather than beside the aggregate that builds it: this module
 * is the authority for what leaves the server, and it is client-safe, so the
 * components can name the type without importing the database.
 */
export interface ProjectProgram {
  courseId: string;
  courseName: string;
  id: string;
}

/**
 * How a program reads wherever it is named in full: the detail page badges,
 * the staff checkbox list, and the label arrays the edit log stores. One
 * function because those three have to agree, and the edit log's rows are
 * read back long after the fact. Takes the two halves rather than a whole
 * `ProjectProgram` so the server can call it on a bare query row.
 */
export function programLabel(program: {
  courseId: string;
  courseName: string;
}): string {
  return `${program.courseId} ${program.courseName}`;
}

function isOwner(project: VisibleProject, viewer: Viewer): boolean {
  return !!viewer && project.proposerId === viewer.id;
}

export function canSeeProject(
  project: VisibleProject,
  viewer: Viewer
): boolean {
  if (isStaff(viewer)) {
    return true;
  }
  if (project.deletedAt) {
    return false;
  }
  if (isOwner(project, viewer)) {
    return true;
  }
  // Published and archived projects are part of the public catalog (the
  // projects list exposes both, archived via the "archived only" filter), so a
  // detail page must not 404 for a project the list linked to.
  return project.status === "published" || project.status === "archived";
}

/**
 * The status timeline (transition history and its comments) is private to the
 * people involved in the review: staff and the project's proposer. Everyone
 * else, signed in or not, sees only the public metadata and the current status.
 */
export function canSeeStatusHistory(
  project: VisibleProject,
  viewer: Viewer
): boolean {
  return isStaff(viewer) || isOwner(project, viewer);
}

export function canEditProject(
  project: VisibleProject,
  viewer: Viewer
): boolean {
  if (!viewer) {
    return false;
  }
  if (project.deletedAt) {
    return false;
  }
  if (isStaff(viewer)) {
    return true;
  }
  if (!isOwner(project, viewer)) {
    return false;
  }
  return project.status !== "archived";
}

/**
 * Who may duplicate a project into a new draft to run it again (#489): staff,
 * and the proposer on their own. Only a project that has run or is running:
 * one still in review is edited, not duplicated. The page offers the action by
 * this rule and `duplicateProjectAs` applies it again on the locked row.
 */
export function canDuplicateProject(
  project: VisibleProject,
  viewer: Viewer
): boolean {
  if (project.deletedAt) {
    return false;
  }
  if (!(isStaff(viewer) || isOwner(project, viewer))) {
    return false;
  }
  return project.status === "published" || project.status === "archived";
}

/**
 * Private notes are the proposer's and staff's shared scratchpad: submission
 * context that should never reach the public catalog, but that the proposer who
 * wrote it must still be able to read and revise. Anyone else, signed in or
 * not, never sees it.
 */
export function canSeePrivateNotes(
  project: VisibleProject,
  viewer: Viewer
): boolean {
  return isStaff(viewer) || isOwner(project, viewer);
}

/**
 * Writing private notes follows the same rule as reading them. Callers must
 * still check {@link canEditProject} first: this only answers "may this viewer
 * touch the notes field", not "may this viewer edit the project at all".
 */
export function canWritePrivateNotes(
  project: VisibleProject,
  viewer: Viewer
): boolean {
  return canSeePrivateNotes(project, viewer);
}

/** The columns the projection reads, named structurally rather than by import. */
export interface ProjectRow extends VisibleProject {
  acceptingApplicants: boolean;
  contactEmail: string | null;
  contactName: string | null;
  description: string | null;
  imageUrl: string | null;
  isSponsored: boolean;
  licenseRestrictions: string | null;
  mentorEmail: string | null;
  minQualifications: string | null;
  notes: string | null;
  objectives: string | null;
  prefQualifications: string | null;
  problemStatement: string | null;
  /**
   * Aggregated from `project_programs`, not columns of `projects`: the
   * caller runs a correlated subquery, so this is empty for a project in no
   * program and loses one entry when a program is deleted out from under it
   * (the join row is `on delete cascade`). Ordered by `course_id` inside the
   * aggregate, so no renderer sorts.
   */
  programs: ProjectProgram[];
  requiresNdaIp: boolean;
  socialSummary: string | null;
  studentProposed: boolean;
  teamsSupported: number;
  title: string;
  url: string | null;
}

export interface ProjectDetailView {
  /** Public. False marks a full roster; the project still lists. See #72. */
  acceptingApplicants: boolean;
  contactEmail: string | null;
  contactName: string | null;
  deletedAt: Date | null;
  description: string | null;
  id: string;
  imageUrl: string | null;
  /** Staff and the proposer see the value; everyone else sees null. */
  isSponsored: boolean | null;
  licenseRestrictions: string | null;
  minQualifications: string | null;
  notes: string | null;
  objectives: string | null;
  prefQualifications: string | null;
  problemStatement: string | null;
  /**
   * Public, the same programs every card and the public table already
   * carry, and now a set rather than one value (#462). Each entry keeps its
   * id, which is what the staff checkbox list reads back, alongside the two
   * label halves the badges render.
   */
  programs: ProjectProgram[];
  requiresNdaIp: boolean;
  /**
   * Public, and public by construction rather than by choice: this is the
   * text of the `og:description` tag on a page anyone can fetch (#498). Null
   * until a model has written one, which `socialDescription` handles by
   * falling back to the project's own prose.
   *
   * The three columns beside it in the schema (`socialSummarySourceHash`,
   * `socialSummaryUpdatedAt`, `socialSummaryIsManual`) are deliberately absent,
   * the way the scope assessment's three are. Staff read those through
   * `src/server/social-summary.ts`.
   */
  socialSummary: string | null;
  status: ProjectStatus;
  studentProposed: boolean;
  teamsSupported: number;
  title: string;
  url: string | null;
}

/**
 * What the project detail and edit pages may read.
 *
 * `/projects/$id` is public, so this payload reaches anonymous viewers. Every
 * field is named here, which is the property worth keeping: adding a column to
 * `projects` cannot leak through it, because nothing copies the row wholesale.
 *
 * Before this the rule lived in two places. `stripPrivateFields` nulled two
 * columns and the caller patched three more inline, which is what a fix looks
 * like when someone finds a leak at the call site instead of in the module.
 *
 * `proposerEmail` is absent rather than nulled. Nothing reads it here, and the
 * staff panel gets the proposer through `getProposerForEditAs`, which is
 * staff-gated at the server rather than made safe by an assignment.
 */
export function projectDetailView(
  project: ProjectRow,
  viewer: Viewer
): ProjectDetailView {
  return {
    id: project.id,
    title: project.title,
    description: project.description,
    problemStatement: project.problemStatement,
    objectives: project.objectives,
    minQualifications: project.minQualifications,
    prefQualifications: project.prefQualifications,
    url: project.url,
    contactEmail: project.contactEmail,
    contactName: project.contactName,
    imageUrl: project.imageUrl,
    licenseRestrictions: project.licenseRestrictions,
    // Public by design: a student needs to know an agreement is involved
    // before applying, and this is what a catalog filter would key on.
    requiresNdaIp: project.requiresNdaIp,
    teamsSupported: project.teamsSupported,
    acceptingApplicants: project.acceptingApplicants,
    // Public by design, and not a new decision: the listing has shown the
    // program on every card and in the Program column since before the
    // detail page existed, so a student who clicked through from a card was
    // the only viewer it was hidden from (#449). `programs.description` and
    // the two staff-only numbers that size a program stay out. Passed
    // through rather than copied field by field, and never reordered: the
    // aggregate already sorted by `course_id`.
    programs: project.programs,
    status: project.status as ProjectStatus,
    deletedAt: project.deletedAt,
    // The one viewer-dependent field, and the reason this cannot be a SQL
    // column map: the rule is which columns for THIS viewer, not which columns.
    notes: canSeePrivateNotes(project, viewer) ? project.notes : null,
    // Same audience as the private notes: staff and the proposer. Sponsorship
    // is closer to a funding conversation than a project attribute, so it
    // does not reach the public payload. Nulled rather than omitted, because
    // this projection returns one fixed key set for every viewer and
    // project-visibility.test.ts pins that. The proposer is included because
    // they declare it on the form: hide it from them and an edit round-trip
    // would silently reset the flag.
    isSponsored: canSeePrivateNotes(project, viewer)
      ? project.isSponsored
      : null,
    // Public by design: the marker a student browsing the catalog is looking
    // for. Nothing about the mentor is named here and nothing must be: the
    // address is one staff typed, which the person may never have chosen to
    // publish, and the name follows it (#336). Both stay on the staff read
    // in projects-queries.ts. See #75, #304, #402.
    studentProposed: project.studentProposed,
    // Public for every viewer, including anonymous ones, because this is the
    // string the page publishes as its `og:description` (#498). Not
    // viewer-dependent, unlike `notes` and `isSponsored` above: there is no
    // audience that may see the project's page but not its preview text.
    socialSummary: project.socialSummary,
  };
}

/**
 * Comments are a private dialogue between the project submitter and staff.
 * Staff see every comment; the submitter sees only non-internal comments;
 * everyone else (other signed-in users, anonymous viewers) sees none.
 */
export function filterCommentsForViewer<T extends VisibleComment>(
  comments: T[],
  viewer: Viewer,
  project: VisibleProject
): T[] {
  if (isStaff(viewer)) {
    return comments;
  }
  if (isOwner(project, viewer)) {
    return comments.filter((c) => !c.isInternal);
  }
  return [];
}
