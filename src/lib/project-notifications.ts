/**
 * Who receives a project notification, and what it says.
 *
 * Pure and client-safe, the same shape `inventory-notifications.ts` already
 * has and for the same reason: the decision used to be welded to the
 * `tx.insert` in `src/server/_internal/notify.ts`, so the only way to ask
 * "does the proposer get told when staff move their own project" was a full
 * request lifecycle against docker Postgres.
 *
 * The transaction's job is the insert. This module's job is the choice.
 *
 * The strings here moved verbatim from `notify.ts`. #957 reworded the
 * messages once since, when the bell began to show them under the title: a
 * message now says only what its title does not, and is empty when the title
 * says it all. Reword one only for a reason of its own.
 */

import type { NotificationRow } from "./notification-row";
import type { ProjectStatus } from "./vocabularies";

/** The parts of a project these decisions read. */
export interface NotifiableProject {
  id: string;
  proposerId: string | null;
  title: string;
}

/** The parts of a comment these decisions read. */
export interface NotifiableComment {
  authorId: string;
  content: string;
  id: string;
  isInternal: boolean | null;
  parentId: string | null;
}

/**
 * The proposer, unless there is none or they are the one who acted.
 *
 * Both single-recipient decisions below open with this, which is the whole of
 * the "silence" rule they share: staff moving somebody else's project notifies
 * that person, and a proposer moving their own project notifies nobody,
 * because the only person to tell is the one who just clicked the button.
 */
function proposerToTell(
  project: NotifiableProject,
  actorId: string
): string | null {
  if (!project.proposerId || project.proposerId === actorId) {
    return null;
  }
  return project.proposerId;
}

/**
 * What an archive adds to its notice (#489): how to run the project again,
 * or nothing for any other status. In the message, under a title that says
 * the project was archived (#957).
 */
function rerunOffer(newStatus: ProjectStatus, count: number): string {
  if (newStatus !== "archived") {
    return "";
  }
  return `To run ${count === 1 ? "it" : "one"} again, duplicate it as a draft.`;
}

/**
 * A message of several parts, one to a line, leaving out the empty ones. The
 * bell keeps the line breaks, so a staff comment with no full stop does not
 * run into the sentence after it.
 */
function lines(...parts: string[]): string {
  return parts.filter((part) => part !== "").join("\n");
}

/** The notice a status change owes the proposer, or none. */
export function statusChangeNotification(
  project: NotifiableProject,
  newStatus: ProjectStatus,
  actorId: string,
  comment?: string | null
): NotificationRow | null {
  const userId = proposerToTell(project, actorId);
  if (!userId) {
    return null;
  }
  const changesRequested = newStatus === "changes_requested";
  const trimmed = comment?.trim();
  return {
    userId,
    type: "status_change",
    title: changesRequested
      ? `Changes requested on '${project.title}'`
      : `Your project '${project.title}' is now ${newStatus}`,
    message: changesRequested && trimmed ? trimmed : rerunOffer(newStatus, 1),
    link: `/projects/${project.id}`,
  };
}

/** The notice a soft delete, restore or hard delete owes the proposer. */
export function softDeleteNotification(
  project: NotifiableProject,
  action: "soft-deleted" | "restored" | "hard-deleted",
  actorId: string
): NotificationRow | null {
  const userId = proposerToTell(project, actorId);
  if (!userId) {
    return null;
  }
  return {
    userId,
    type: "soft_delete",
    title: `Your project '${project.title}' was ${action} by staff`,
    message: "",
    link: `/projects/${project.id}`,
  };
}

/** The notice a reassignment owes the new proposer, or none. */
export function proposerReassignedNotification(
  project: NotifiableProject,
  actorId: string
): NotificationRow | null {
  const userId = proposerToTell(project, actorId);
  if (!userId) {
    return null;
  }
  return {
    userId,
    type: "proposer_reassigned",
    title: `You are now the proposer of '${project.title}'`,
    message: "",
    link: `/projects/${project.id}`,
  };
}

/**
 * The notice staff duplicating a project owes its proposer (#489), or none.
 * `copy` is the new draft, which keeps the original's title and proposer, and
 * is what the row links to.
 */
export function projectDuplicatedNotification(
  copy: NotifiableProject,
  actorId: string
): NotificationRow | null {
  const userId = proposerToTell(copy, actorId);
  if (!userId) {
    return null;
  }
  return {
    userId,
    type: "project_duplicated",
    title: `Staff duplicated your project '${copy.title}' as a new draft`,
    message: "Update it and submit it for review to run the project again.",
    link: `/projects/${copy.id}`,
  };
}

/**
 * The notice a claim owes the account it linked projects to. One row for the
 * batch, whatever the count: the account was just verified, and a bell with
 * five identical rows says less than one that counts.
 */
export function projectsClaimedNotification(
  userId: string,
  count: number
): NotificationRow {
  const noun = count === 1 ? "project was" : "projects were";
  return {
    userId,
    type: "projects_claimed",
    title: `${count} ${noun} linked to your account`,
    message:
      "Projects proposed under your email address before you signed up are now yours to edit and follow.",
    link: "/my/projects",
  };
}

/**
 * The notices a batch archive or publish owes (#889): one row per proposer,
 * as a claim writes, so an end-of-term archive does not push a sponsor's
 * other notices out of a ten-row bell. A proposer with one project in the
 * batch gets the row a single transition writes; one with several gets one
 * row that counts them and links to their list. Nobody is told twice, the
 * actor is never told, and a project with no proposer tells nobody.
 *
 * The batch comment rides in every row's message, ahead of an archive's offer
 * to run the project again. `statusChangeNotification` carries a comment only
 * for changes requested, so the single-project row keeps its title and link
 * and swaps the message for one that carries the comment when staff wrote one.
 */
export function batchStatusChangeNotifications(
  batch: readonly NotifiableProject[],
  newStatus: ProjectStatus,
  actorId: string,
  comment?: string | null
): NotificationRow[] {
  const byProposer = new Map<string, NotifiableProject[]>();
  for (const project of batch) {
    const userId = proposerToTell(project, actorId);
    if (!userId) {
      continue;
    }
    const theirs = byProposer.get(userId) ?? [];
    theirs.push(project);
    byProposer.set(userId, theirs);
  }
  const trimmed = comment?.trim();
  const rows: NotificationRow[] = [];
  for (const [userId, theirs] of byProposer) {
    if (theirs.length === 1) {
      const single = statusChangeNotification(theirs[0], newStatus, actorId);
      if (single) {
        rows.push(
          trimmed
            ? { ...single, message: lines(trimmed, rerunOffer(newStatus, 1)) }
            : single
        );
      }
      continue;
    }
    rows.push({
      userId,
      type: "status_change",
      title: `${theirs.length} of your projects were ${newStatus}`,
      message: lines(trimmed ?? "", rerunOffer(newStatus, theirs.length)),
      link: "/my/projects",
    });
  }
  return rows;
}

/**
 * The notices a comment owes, deduped, in insertion order.
 *
 * `parentAuthorId` is a parameter rather than something this module looks up,
 * which is the seam: finding the parent comment's author is a `tx.select`, so
 * it stays in `notify.ts` and only its answer crosses into the decision. Pass
 * `null` when the comment is a root comment, or when the parent could not be
 * found on this project.
 *
 * Returns many rather than one, because a reply notifies the proposer and the
 * parent's author both, and a `Set` is what stops the proposer replying to
 * their own thread from being told twice.
 */
export function commentNotifications(
  project: NotifiableProject,
  comment: NotifiableComment,
  parentAuthorId: string | null
): NotificationRow[] {
  // An internal comment is staff talking among themselves, so nobody outside
  // that conversation hears about it. Checked before recipients are gathered,
  // not after, so no branch below has to remember it.
  if (comment.isInternal) {
    return [];
  }

  const recipients = new Set<string>();
  if (project.proposerId && comment.authorId !== project.proposerId) {
    recipients.add(project.proposerId);
  }
  if (parentAuthorId && parentAuthorId !== comment.authorId) {
    recipients.add(parentAuthorId);
  }

  return [...recipients].map((userId) => ({
    userId,
    type: "comment",
    title: `New comment on '${project.title}'`,
    message: comment.content.slice(0, 200),
    link: `/projects/${project.id}#comment-${comment.id}`,
  }));
}
