import type { ProjectStatus } from "./vocabularies";

/** One project on the other end of a duplicate, as the page names it. */
export interface RerunProject {
  archivedAt: Date | string | null;
  id: string;
  publishedAt: Date | string | null;
  /** True only for staff, who alone may see a soft-deleted project. */
  softDeleted: boolean;
  status: ProjectStatus;
  title: string;
}

/**
 * How a project relates to its reruns (#489). Reaches staff and the project's
 * proposer only, and names only projects that viewer may see.
 */
export interface ProjectReruns {
  /** Newest first. */
  copies: RerunProject[];
  /**
   * Whether the project was duplicated from another, which the edit form says
   * even when `original` is null because the viewer may no longer see it.
   */
  isCopy: boolean;
  original: RerunProject | null;
}

/**
 * When a project was archived or published, whichever it is now, for
 * "Duplicated from X, archived <date>". A republished project keeps its first
 * publication date. Null when the date is not on file, as for an import, or
 * when it is neither any more.
 */
export function rerunDate(
  project: RerunProject
): { value: Date | string; verb: "archived" | "published" } | null {
  if (project.status === "archived" && project.archivedAt) {
    return { value: project.archivedAt, verb: "archived" };
  }
  if (project.status === "published" && project.publishedAt) {
    return { value: project.publishedAt, verb: "published" };
  }
  return null;
}
