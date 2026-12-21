/**
 * The closed vocabularies, written once.
 *
 * Each tuple is the single source for one set of legal values, and the
 * modules below derive their union from it. Before this, every vocabulary was
 * written out twice with nothing linking the copies, so a value added to one
 * and not the other was either a row Postgres accepts that the app cannot
 * name, or a status the app hands to a column that rejects it at runtime
 * (#102).
 *
 * The four status tuples are anchored twice over, because `src/db/schema.ts`
 * hands each one to `pgEnum` and the column then refuses anything the tuple
 * does not name. `USER_ROLES` is not: `user.role` is `text`, owned by Better
 * Auth. The tuple is the whole anchor there, which is why it belongs here
 * rather than beside the one consumer that happened to export a list first.
 *
 * This module lives in `src/lib` rather than beside the schema on purpose:
 * `src/lib` is pure and client-safe, and deriving these unions from
 * `schema.ts` would pull `drizzle-orm` into the client bundle. Nothing here
 * imports anything, so that stays true by construction.
 *
 * `as const` is what makes it work at both ends. It gives `pgEnum` the
 * `Readonly<[U, ...U[]]>` tuple its overload wants, and it gives the
 * `[number]` index below a union of literals rather than `string`.
 */

export const PROJECT_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "changes_requested",
  "published",
  "archived",
] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const INVENTORY_ITEM_STATUSES = [
  "available",
  "requested",
  "reserved",
  "checked_out",
  "maintenance",
  "retired",
] as const;

export type ItemStatus = (typeof INVENTORY_ITEM_STATUSES)[number];

export const INVENTORY_REQUEST_ITEM_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "cancelled",
  "returned",
] as const;

export type InventoryRequestItemStatus =
  (typeof INVENTORY_REQUEST_ITEM_STATUSES)[number];

/**
 * Where a custom line is: a request for equipment the inventory does not
 * hold. The same five slots as a request line (undecided, decided yes and
 * still live, succeeded, refused, withdrawn), with two words swapped on
 * purpose. `sourcing` rather than `approved`, because approving a request
 * line hands over a physical thing and a custom line has no item yet;
 * `fulfilled` rather than `returned`, because an acquisition succeeds when
 * the thing exists rather than when it comes back (ADR-0018).
 */
export const INVENTORY_CUSTOM_LINE_STATUSES = [
  "pending",
  "sourcing",
  "fulfilled",
  "rejected",
  "cancelled",
] as const;

export type InventoryCustomLineStatus =
  (typeof INVENTORY_CUSTOM_LINE_STATUSES)[number];

/**
 * What a notification row is about. The first fourteen were string literals
 * scattered across `project-notifications.ts` and `inventory-notifications.ts`
 * with the column typed `text`, so a misspelled type was a row the bell could
 * not classify and nothing refused (#288). `proposer_reassigned` and
 * `projects_claimed` are listed ahead of the two events the second half of
 * #288 gives a row, so the enum is created once rather than altered in a
 * second migration. `project_duplicated` is the first added by one (#489).
 * Grouped by domain, project then inventory; nothing displays this list, so no
 * reader's order competes.
 */
export const NOTIFICATION_TYPES = [
  "status_change",
  "soft_delete",
  "comment",
  "proposer_reassigned",
  "projects_claimed",
  "project_duplicated",
  "inventory_request_approved",
  "inventory_request_rejected",
  "inventory_item_checked_out",
  "inventory_item_returned",
  "inventory_request_closed",
  "inventory_custom_sourcing",
  "inventory_custom_sourcing_note",
  "inventory_custom_fulfilled",
  "inventory_custom_rejected",
  "inventory_pickup_overdue",
  "inventory_checkout_overdue",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * The roles an account can hold, in ascending order of what they may do.
 *
 * This was written out five times in `src/`, in two orders, with nothing
 * linking the copies: the analytics breakdown, the wire contract in
 * `src/server/users.ts`, the admin filter dropdown, and a `type Role` union in
 * each of the two user admin components. `scripts/seed-dev.ts` held a sixth. A
 * fourth role added to one and not the others is a role nobody can filter by,
 * a role the admin table cannot assign, and a bar missing from the analytics
 * chart, and no type related any two of them (#274).
 *
 * There is no reader's order beside this one, and none was lost: the two
 * orders this replaced disagreed by accident rather than because anybody had
 * decided what a reader wants. `PROJECT_STATUSES_IN_DISPLAY_ORDER` exists
 * because a reader does want a different order there, reading
 * `changes_requested` as the step back out of review where the tuple lists it
 * as one of two outcomes (ADR-0014). The precedent is written down if a role
 * chart ever earns it; until then this order serves the admin filter, the role
 * select on the user detail page and the analytics breakdown alike.
 *
 * `STAFF_ROLES` in `viewer.ts` is the subset that carries staff powers, and
 * `isAdmin` there is the narrower question still. Neither is derived from
 * this tuple by a rule, because which roles are staff is a judgement rather
 * than a consequence of the list; `STAFF_ROLES` is constrained to be a subset
 * of it, so a role renamed here fails to compile there.
 */
export const USER_ROLES = ["user", "instructor", "admin"] as const;

export type UserRole = (typeof USER_ROLES)[number];

/**
 * How a proposer heard about EECS Capstone (#783), in the order the submit
 * dialog lists them. Stored as `text` rather than a `pgEnum`, because this
 * list will change and retiring an enum value means rebuilding the type, so
 * this tuple and the server's validator are the whole anchor, as for
 * `USER_ROLES`. The labels are in `referral.ts`.
 */
export const REFERRAL_SOURCES = [
  "colleague",
  "osu_faculty_staff",
  "student_alum",
  "event",
  "capstone_staff",
  "web",
  "social",
  "returning",
  "osu_student",
  "other",
] as const;

export type ReferralSource = (typeof REFERRAL_SOURCES)[number];

/**
 * Constrains one union to be a subset of another, and resolves to the subset.
 * `Part extends Whole` is the assertion: a member of `Part` that `Whole` does
 * not have fails to compile where the alias is used.
 *
 * A hand-written subset of a vocabulary, like `RequestLineOutcome`, declares
 * itself through it, so a member the whole does not have is a compile error at
 * the declaration rather than a value the column rejects at runtime.
 */
export type SubsetOf<Whole extends string, Part extends Whole> = Part;
