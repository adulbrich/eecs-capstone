import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
// The vocabularies live in src/lib so the client-safe modules can derive
// their unions from them without importing this file, and therefore without
// pulling drizzle-orm into the client bundle (#102).
import type {
  AiRefreshKind,
  AiRefreshOutcome,
  AiRefreshTrigger,
} from "#/lib/ai-refresh";
import {
  INVENTORY_CUSTOM_LINE_STATUSES,
  INVENTORY_ITEM_STATUSES,
  INVENTORY_REQUEST_ITEM_STATUSES,
  NOTIFICATION_TYPES,
  PROJECT_STATUSES,
} from "#/lib/vocabularies";

import { user } from "./auth-schema";

export * from "./auth-schema";

/**
 * Read-only tsvector column. Populated by Postgres via GENERATED ALWAYS AS
 * (see migration 0002). Never write to it from TS. To change the weight
 * expression, drop the column and re-add it in a new migration.
 */
const tsvector = customType<{ data: string; driverData: string }>({
  dataType: () => "tsvector",
});

// Enums
export const projectStatusEnum = pgEnum("project_status", PROJECT_STATUSES);

export const notificationTypeEnum = pgEnum(
  "notification_type",
  NOTIFICATION_TYPES
);

export const categoryDomainEnum = pgEnum("category_domain", [
  "project",
  "inventory",
]);

/** Named so the writers can recognise a violation of exactly this index. */
export const PROGRAM_COURSE_ID_INDEX = "programs_course_id_unique_idx";

export const programs = pgTable(
  "programs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /**
     * The identity of a program, and not merely a label: the card's meta
     * line, the Program column on both listings, the admin breadcrumb and
     * the staff CSV all render this alone, with no course name beside it to
     * tell two programs apart. Unique on `lower()` since #472, because
     * `cs467` and `CS467` are one course, the same reason
     * `CATEGORY_NAME_INDEX` keys on `lower(name)`.
     */
    courseId: text("course_id").notNull(),
    /**
     * Deliberately not unique. The three 30-week programs share the display
     * name "Capstone (30 weeks)" on purpose, which is why
     * `import-legacy.mjs` matches on the course id alone.
     */
    courseName: text("course_name").notNull(),
    description: text("description"),
    /**
     * How many academic terms the course runs, so a proposal can be judged
     * against the right bar. Staff-editable, never public: `listProgramsImpl`
     * projects the public columns by name and leaves this out. Nullable so an
     * unset value is visibly unset rather than judged against a wrong bar
     * (#61).
     */
    termCount: integer("term_count"),
    /**
     * How many student teams the office expects to place in this course, the
     * denominator the analytics dashboard compares published team slots
     * against (#34). Staff-editable, never public, and nullable so an unset
     * value renders as "not set" rather than as a comparison against zero.
     */
    expectedTeams: integer("expected_teams"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /**
     * On `lower()` rather than on the column, so the stored spelling stays
     * whatever staff typed and ADR-0015 does not come into it: nothing is
     * normalized on write here, only compared.
     */
    uniqueIndex(PROGRAM_COURSE_ID_INDEX).on(sql`lower(${t.courseId})`),
  ]
);

export const programInstructors = pgTable(
  "program_instructors",
  {
    programId: uuid("program_id")
      .references(() => programs.id, { onDelete: "cascade" })
      .notNull(),
    userId: text("user_id")
      .references(() => user.id, { onDelete: "cascade" })
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.programId, t.userId] })]
);

/** Named so the writers can recognise a violation of exactly this index. */
export const CATEGORY_NAME_INDEX = "categories_domain_type_name_unique_idx";

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    /**
     * What this category classifies. A closed set, unlike `type`: domains are
     * known at design time, facets are invented by staff. Conflating the two in
     * one column is what made "inventory" render as a fifth project facet.
     */
    domain: categoryDomainEnum("domain").notNull(),
    /**
     * The facet within the project domain: technology, industry, field, or
     * anything staff create. Null for inventory categories, which are flat.
     * Never a fact that is a column on `projects` (ADR-0021).
     */
    type: text("type"),
    /**
     * One sentence defining what belongs here: the definition a model is
     * given when it picks a project's categories (#31). Staff only, never
     * public: `listCategoriesImpl` projects the catalog columns by name and
     * leaves this out. Nullable, because a category staff create from a
     * picker carries none.
     */
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /**
     * Two rows may not name the same thing in the same domain. Nothing stopped
     * that before, and at 100+ projects a term a model proposing categories
     * (#31) turns an occasional duplicate into a catalog of near-identical
     * rows. A split "Robotics" also breaks the all-match filter: a student who
     * ticks both chips gets nothing back.
     *
     * Three details a plain UNIQUE (domain, type, name) gets wrong.
     *
     * `coalesce(type, '')`, because Postgres treats NULLs as distinct in a
     * unique index and every inventory category carries `type = null`, so they
     * would all be unconstrained. `NULLS NOT DISTINCT` says the same thing on
     * PG15+, but Drizzle's index builder cannot express it and a SQL-only index
     * is invisible here, the way `notifications_overdue_unique_idx` is.
     *
     * `lower(name)`, because "Robotics" and "robotics" are one category.
     *
     * `domain` in the key, so a project category and an inventory category may
     * share a name. They are different pickers, and `domain` is closed and
     * immutable on update.
     */
    uniqueIndex(CATEGORY_NAME_INDEX).on(
      t.domain,
      sql`coalesce(${t.type}, '')`,
      sql`lower(${t.name})`
    ),
  ]
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    title: text("title").notNull(),
    description: text("description"),
    problemStatement: text("problem_statement"),
    objectives: text("objectives"),
    minQualifications: text("min_qualifications"),
    prefQualifications: text("pref_qualifications"),
    url: text("url"),
    contactEmail: text("contact_email"),
    contactName: text("contact_name"),
    imageUrl: text("image_url"),
    licenseRestrictions: text("license_restrictions"),
    // The checkbox that gates licenseRestrictions in the form, and the column
    // the public catalog can filter on. The invariant the write path keeps:
    // false means licenseRestrictions is null, so an empty restrictions field
    // and "no agreement required" can never disagree.
    requiresNdaIp: boolean("requires_nda_ip").notNull().default(false),
    // Staff-only. OSU asks a submitter to say whether the project is
    // sponsored; the amount is a conversation, not a column.
    isSponsored: boolean("is_sponsored").notNull().default(false),
    // Public. Marks a project as a student's own proposal. Set by staff only,
    // during review; a student has no reason to self-classify. A duplicate
    // copies what staff set on its original (#489). Not derived from the
    // proposer's role or affiliation, both of which drift. Says nothing about
    // mentorship since #304: a student project may or may not have a mentor
    // recorded. See #75.
    studentProposed: boolean("student_proposed").notNull().default(false),
    // Mentorship is this address and nothing else (#402): no state beside
    // it, so a project with no mentor is one with a null here. Staff-only,
    // never in a public payload. Resolved to a name at read time by a
    // case-insensitive match on user.email. No FK and no mentor_id:
    // mentorship grants no permission, so an id would be a denormalization
    // with nothing to trust it for. Written by updateProjectMentorshipAs
    // only; #84 nulls it when that account is deleted.
    mentorEmail: text("mentor_email"),
    // Public. A boolean rather than a status: "published and closed" is a
    // valid state, and a new enum value would force every transition guard
    // and email to decide what it means. Staff and the proposer edit it as an
    // ordinary form field. Placement (#644) runs in the browser and never
    // reads it (ADR-0056).
    acceptingApplicants: boolean("accepting_applicants")
      .notNull()
      .default(true),
    teamsSupported: integer("teams_supported").notNull().default(1),
    /** Staff-visible only; never returned in public queries. */
    notes: text("notes"),

    proposerId: text("proposer_id").references(() => user.id, {
      onDelete: "set null",
    }),
    proposerEmail: text("proposer_email"),
    // How the proposer heard about EECS Capstone (#783). The pair describes
    // the person, and sits on the project so a proposer without an account
    // can have one. Staff-only, never in a public payload. The proposer
    // answers once, on their first submit; staff fill it in from the Proposer
    // section. `text` and not a `pgEnum`, because the list in
    // `REFERRAL_SOURCES` will change. No source means no detail, which
    // `referralFields` keeps. #84 nulls the detail, which may name a third
    // party, when the proposer's account is deleted, and keeps the source.
    referralSource: text("referral_source"),
    referralDetail: text("referral_detail"),
    // The project this one was duplicated from (#489). Written once, by
    // `duplicateProjectAs`. Never in a public payload: it is read with the
    // private panel, filtered to the projects the viewer may see.
    duplicatedFromId: uuid("duplicated_from_id").references(
      (): import("drizzle-orm/pg-core").AnyPgColumn => projects.id,
      { onDelete: "set null" }
    ),
    status: projectStatusEnum("status").notNull().default("draft"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),

    searchVector: tsvector("search_vector")
      .notNull()
      .generatedAlwaysAs(
        sql`setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(description, '')), 'B') || setweight(to_tsvector('english', coalesce(problem_statement, '')), 'B') || setweight(to_tsvector('english', coalesce(objectives, '')), 'C') || setweight(to_tsvector('english', coalesce(min_qualifications, '')), 'C') || setweight(to_tsvector('english', coalesce(pref_qualifications, '')), 'C')`
      ),
    /**
     * Semantic embedding of the project's text, written only while the
     * project is published or archived (`isEmbeddableStatus`). Null means
     * "not embedded yet" and must never be treated as "no match": such rows
     * sort last, they are not filtered out. The 547 rows imported from the
     * legacy portal landed archived with no vector, which is what
     * `scripts/backfill-embeddings.mjs` fills in (#427).
     */
    embedding: vector("embedding", { dimensions: 1024 }),
    embeddingSourceHash: text("embedding_source_hash"),
    /**
     * The staff-only scope assessment (#61), mirroring the embedding columns:
     * the stored verdict, the hash of the text it was computed from, and
     * when. None of the three enters `projectDetailView` or
     * `projectSummarySelect`; a mismatched hash renders as "assessed against
     * an earlier version" rather than re-running.
     */
    scopeAssessment: jsonb("scope_assessment"),
    scopeAssessmentSourceHash: text("scope_assessment_source_hash"),
    scopeAssessmentUpdatedAt: timestamp("scope_assessment_updated_at", {
      withTimezone: true,
    }),
    /**
     * The one-line summary behind `og:description` on the project's page
     * (#498), written by a model from the title, description and problem
     * statement, on the same two call sites and the same hash rule as the
     * embedding above. Null means "not generated yet", which is every project
     * until it is next published, archived or edited, and every project at all
     * if Bedrock is unavailable; `socialDescription` in `src/lib/social-meta.ts`
     * falls back to the project's own prose rather than emitting nothing.
     *
     * Unlike the embedding and the scope assessment, `socialSummary` IS public:
     * it is named in `projectDetailView`, because a meta tag is public by
     * construction. The other three columns are not, and stay staff-only
     * through `src/server/social-summary.ts`.
     */
    socialSummary: text("social_summary"),
    socialSummarySourceHash: text("social_summary_source_hash"),
    socialSummaryUpdatedAt: timestamp("social_summary_updated_at", {
      withTimezone: true,
    }),
    /**
     * Set when staff save their own wording, cleared when they regenerate.
     * The hash alone cannot carry this: it detects that the source text
     * changed, not that a human deliberately wrote what is stored, so without
     * this flag an unrelated edit to the description would silently overwrite
     * a correction. Nothing human writes to `embedding`, which is why that
     * column needs no equivalent.
     */
    socialSummaryIsManual: boolean("social_summary_is_manual")
      .notNull()
      .default(false),
    embeddingUpdatedAt: timestamp("embedding_updated_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("projects_status_idx").on(t.status),
    index("projects_deleted_at_idx").on(t.deletedAt),
    index("projects_proposer_id_idx").on(t.proposerId),
    index("projects_proposer_email_idx").on(t.proposerEmail),
    index("projects_published_at_idx").on(t.publishedAt),
    index("projects_duplicated_from_id_idx").on(t.duplicatedFromId),
    index("projects_embedding_idx").using(
      "hnsw",
      t.embedding.op("vector_cosine_ops")
    ),
  ]
);

/**
 * A user's own interest statement and its embedding.
 *
 * Deliberately not columns on `user`: every column there is one Better Auth
 * knows, its own or a `user.additionalFields` entry, and it has no vector type.
 */
export const userInterests = pgTable("user_interests", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  interestsText: text("interests_text").notNull(),
  embedding: vector("embedding", { dimensions: 1024 }),
  embeddingSourceHash: text("embedding_source_hash"),
  embeddingUpdatedAt: timestamp("embedding_updated_at", {
    withTimezone: true,
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const projectCategories = pgTable(
  "project_categories",
  {
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    categoryId: uuid("category_id")
      .references(() => categories.id, { onDelete: "cascade" })
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.categoryId] }),
    // The primary key only serves project -> categories. Counting "how many
    // projects carry this category" reads the other way, exactly as
    // inventory_item_categories_category_idx already serves the item side.
    index("project_categories_category_idx").on(t.categoryId),
  ]
);

/**
 * Which programs a project runs in (#462). A CS46X section offered both in
 * Corvallis and on Ecampus is one proposal filed under two courses, so this
 * is a set, not a column: zero, one or many rows per project, unordered and
 * displayed in `course_id` order.
 *
 * `on delete cascade` on the program side replaces the `on delete set null`
 * that `projects.program_id` carried. For a project in one program the
 * outcome is the same, and for a shared one it removes only that program.
 */
export const projectPrograms = pgTable(
  "project_programs",
  {
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    programId: uuid("program_id")
      .references(() => programs.id, { onDelete: "cascade" })
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.programId] }),
    // The primary key only serves project -> programs. Counting "how many
    // projects run in this program" reads the other way, the same reason
    // project_categories_category_idx exists.
    index("project_programs_program_idx").on(t.programId),
  ]
);

export const projectCollaborators = pgTable(
  "project_collaborators",
  {
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    userId: text("user_id")
      .references(() => user.id, { onDelete: "cascade" })
      .notNull(),
    role: text("role").default("collaborator"),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })]
);

export const projectComments = pgTable(
  "project_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    authorId: text("author_id")
      .references(() => user.id, { onDelete: "restrict" })
      .notNull(),
    parentId: uuid("parent_id").references(
      (): import("drizzle-orm/pg-core").AnyPgColumn => projectComments.id,
      { onDelete: "cascade" }
    ),
    content: text("content").notNull(),
    isInternal: boolean("is_internal").default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Null until the author first edits. The original text is not kept: the
    // marker exists so a reader knows the words moved, not so anyone can diff
    // them (#503).
    editedAt: timestamp("edited_at", { withTimezone: true }),
  },
  (t) => [index("project_comments_project_idx").on(t.projectId, t.createdAt)]
);

export const projectStatusHistory = pgTable(
  "project_status_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    oldStatus: projectStatusEnum("old_status"),
    newStatus: projectStatusEnum("new_status").notNull(),
    changedBy: text("changed_by")
      .references(() => user.id, { onDelete: "restrict" })
      .notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("project_status_history_project_idx").on(t.projectId, t.createdAt),
  ]
);

export const projectBookmarks = pgTable(
  "project_bookmarks",
  {
    userId: text("user_id")
      .references(() => user.id, { onDelete: "cascade" })
      .notNull(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.projectId] })]
);

// INVENTORY
export const inventoryItemStatusEnum = pgEnum(
  "inventory_item_status",
  INVENTORY_ITEM_STATUSES
);

export const inventoryRequestItemStatusEnum = pgEnum(
  "inventory_request_item_status",
  INVENTORY_REQUEST_ITEM_STATUSES
);

export const inventoryCustomLineStatusEnum = pgEnum(
  "inventory_custom_line_status",
  INVENTORY_CUSTOM_LINE_STATUSES
);

export const inventoryItems = pgTable(
  "inventory_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    serial: text("serial"),
    label: text("label"),
    location: text("location"),
    notes: text("notes"),
    imageUrl: text("image_url"),

    status: inventoryItemStatusEnum("status").notNull().default("available"),
    currentHolderId: text("current_holder_id").references(() => user.id, {
      onDelete: "set null",
    }),
    // The address a hold was assigned to. Mirrors projects.proposerEmail: it
    // survives when no account matches, and current_holder_id is resolved
    // from it when one does.
    currentHolderEmail: text("current_holder_email"),
    currentHolderLabel: text("current_holder_label"),
    // Only meaningful for a hold whose address matched no account: when there
    // is an account, it is authoritative for both and these stay null.
    // Program is free text, not a reference to `programs`, because a walk-in
    // may name a course the table does not have and staff should not be
    // blocked at the counter by that.
    currentHolderName: text("current_holder_name"),
    currentHolderProgram: text("current_holder_program"),
    // A hold does not need a request line (staff can reserve or check out an
    // item that was never carted), so the current hold's dates live here
    // rather than only on inventory_request_items.
    currentPickupBy: timestamp("current_pickup_by", { withTimezone: true }),
    // The rest of the pickup arrangement, beside its deadline and for the
    // same reason: a staff reserve has no line to keep them on. The start of
    // the window, where to collect, and a note for the holder. The place is a
    // copy staff chose, never a read of `location`, which stays staff only.
    currentPickupFrom: timestamp("current_pickup_from", {
      withTimezone: true,
    }),
    currentPickupPlace: text("current_pickup_place"),
    currentPickupNote: text("current_pickup_note"),
    currentDueAt: timestamp("current_due_at", { withTimezone: true }),
    currentRequestItemId: uuid("current_request_item_id"),

    searchVector: tsvector("search_vector")
      .notNull()
      .generatedAlwaysAs(
        sql`setweight(to_tsvector('english', coalesce(name, '')), 'A') || setweight(to_tsvector('english', coalesce(description, '')), 'B')`
      ),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("inventory_items_status_idx").on(t.status),
    index("inventory_items_current_holder_idx").on(t.currentHolderId),
  ]
);

export const inventoryItemCategories = pgTable(
  "inventory_item_categories",
  {
    itemId: uuid("item_id")
      .references(() => inventoryItems.id, { onDelete: "cascade" })
      .notNull(),
    categoryId: uuid("category_id")
      .references(() => categories.id, { onDelete: "cascade" })
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.categoryId] }),
    // The primary key only serves item -> categories. "Which items have this
    // category" and "which categories are in use" both read the other way.
    index("inventory_item_categories_category_idx").on(t.categoryId),
  ]
);

export const inventoryRequests = pgTable(
  "inventory_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .references(() => user.id, { onDelete: "restrict" })
      .notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("inventory_requests_user_created_idx").on(t.userId, t.createdAt),
  ]
);

export const inventoryRequestItems = pgTable(
  "inventory_request_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    requestId: uuid("request_id")
      .references(() => inventoryRequests.id, { onDelete: "cascade" })
      .notNull(),
    itemId: uuid("item_id")
      .references(() => inventoryItems.id, { onDelete: "restrict" })
      .notNull(),

    status: inventoryRequestItemStatusEnum("status")
      .notNull()
      .default("pending"),
    reviewedBy: text("reviewed_by").references(() => user.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewComment: text("review_comment"),

    // The pickup window ends at `pickup_by`; `pickup_from` is its start when
    // staff gave times. Place and note are what staff told the requester on
    // approval, kept after the item moves on.
    pickupFrom: timestamp("pickup_from", { withTimezone: true }),
    pickupBy: timestamp("pickup_by", { withTimezone: true }),
    pickupPlace: text("pickup_place"),
    pickupNote: text("pickup_note"),
    dueAt: timestamp("due_at", { withTimezone: true }),

    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: text("closed_by").references(() => user.id, {
      onDelete: "set null",
    }),
    closedReason: text("closed_reason"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("inventory_request_items_request_idx").on(t.requestId),
    index("inventory_request_items_item_idx").on(t.itemId),
    index("inventory_request_items_status_idx").on(t.status),
  ]
);

// A custom request reuses the envelope above: an `inventory_requests` row
// holds either item lines or custom lines, never both, which the standalone
// form guarantees (ADR-0017). An envelope therefore no longer implies an
// `inventory_request_items` row exists.
export const inventoryCustomLines = pgTable(
  "inventory_custom_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    requestId: uuid("request_id")
      .references(() => inventoryRequests.id, { onDelete: "cascade" })
      .notNull(),
    // What was asked for. Not editable after submit, by anyone: a requester
    // who got it wrong cancels the line and files another.
    name: text("name").notNull(),
    reason: text("reason").notNull(),
    // What was asked for, never stock: an item is one physical thing. The
    // floor of one is enforced by the submit schema, not a CHECK constraint;
    // this schema carries none and this is not the feature to introduce one.
    quantity: integer("quantity").notNull(),
    link: text("link"),

    status: inventoryCustomLineStatusEnum("status")
      .notNull()
      .default("pending"),
    // Two notes because two transitions speak: sourcing says what staff are
    // doing, and the close says how it ended. Neither overwrites the other,
    // and neither is `review_comment`, which the sibling table keeps staff
    // only; both of these are for the requester to read.
    sourcingNote: text("sourcing_note"),
    outcomeNote: text("outcome_note"),
    // Written once, on the first staff decision, and never overwritten, the
    // same rule `inventory_request_items` follows. Sourcing then fulfilling
    // would otherwise lose the date the line left pending.
    reviewedBy: text("reviewed_by").references(() => user.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    // Written by whichever transition closes the line, staff or requester.
    closedBy: text("closed_by").references(() => user.id, {
      onDelete: "set null",
    }),
    closedAt: timestamp("closed_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("inventory_custom_lines_request_idx").on(t.requestId),
    index("inventory_custom_lines_status_idx").on(t.status),
  ]
);

// The items a fulfilled line produced. `RESTRICT` on the item, matching
// `inventory_request_items.item_id` and ADR-0006: an item that fulfilled a
// request can be retired but not hard deleted, because this row is the
// point. The item index answers "which custom line produced this hold" on
// `/my/items` and serves the RESTRICT check on an item delete.
export const inventoryCustomLineItems = pgTable(
  "inventory_custom_line_items",
  {
    customLineId: uuid("custom_line_id")
      .references(() => inventoryCustomLines.id, { onDelete: "cascade" })
      .notNull(),
    itemId: uuid("item_id")
      .references(() => inventoryItems.id, { onDelete: "restrict" })
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.customLineId, t.itemId] }),
    index("inventory_custom_line_items_item_idx").on(t.itemId),
  ]
);

export const inventoryCartItems = pgTable(
  "inventory_cart_items",
  {
    userId: text("user_id")
      .references(() => user.id, { onDelete: "cascade" })
      .notNull(),
    itemId: uuid("item_id")
      .references(() => inventoryItems.id, { onDelete: "cascade" })
      .notNull(),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] })]
);

export const inventoryItemStatusHistory = pgTable(
  "inventory_item_status_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    itemId: uuid("item_id")
      .references(() => inventoryItems.id, { onDelete: "cascade" })
      .notNull(),
    oldStatus: inventoryItemStatusEnum("old_status"),
    newStatus: inventoryItemStatusEnum("new_status").notNull(),
    changedBy: text("changed_by")
      .references(() => user.id, { onDelete: "restrict" })
      .notNull(),
    comment: text("comment"),
    requestItemId: uuid("request_item_id").references(
      () => inventoryRequestItems.id,
      { onDelete: "set null" }
    ),
    holderId: text("holder_id").references(() => user.id, {
      onDelete: "set null",
    }),
    holderLabel: text("holder_label"),
    // Recording the address separately is what lets holder_label go back to
    // meaning a label. Before this, an address that matched no account was
    // written into holder_label, so history could not tell "assigned to an
    // address with no account" from "assigned to the label bob@example.com".
    holderEmail: text("holder_email"),
    holderName: text("holder_name"),
    holderProgram: text("holder_program"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("inventory_item_status_history_item_idx").on(t.itemId, t.createdAt),
  ]
);

export const inventoryItemEditLog = pgTable(
  "inventory_item_edit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    itemId: uuid("item_id")
      .references(() => inventoryItems.id, { onDelete: "cascade" })
      .notNull(),
    editorId: text("editor_id")
      .references(() => user.id, { onDelete: "restrict" })
      .notNull(),
    changedFields: text("changed_fields").array().notNull(),
    oldValues: jsonb("old_values").notNull(),
    newValues: jsonb("new_values").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("inventory_item_edit_log_item_idx").on(t.itemId, t.createdAt)]
);

// NOTIFICATIONS
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .references(() => user.id, { onDelete: "cascade" })
      .notNull(),
    type: notificationTypeEnum("type").notNull(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    link: text("link"),
    read: boolean("read").default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("notifications_user_read_created_idx").on(
      t.userId,
      t.read,
      t.createdAt
    ),
  ]
);

export const projectEditLog = pgTable(
  "project_edit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    editorId: text("editor_id")
      .references(() => user.id, { onDelete: "restrict" })
      .notNull(),
    changedFields: text("changed_fields").array().notNull(),
    oldValues: jsonb("old_values").notNull(),
    newValues: jsonb("new_values").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * The row is the staff inbox's queue as well as the log (#839). Due is set
     * once, at insert, and only for a proposer's edit to an approved or
     * published project (`isOwedStaffEditEmail`); it is never cleared, so it
     * also answers "edited by the proposer after approval" on the admin list.
     * Claimed and emailed are the sweep's: `staff-edit-emails.ts` claims a
     * project's due rows, sends one email for them, then stamps them emailed.
     * Rows from before #839 default to not due, so the deploy sent nothing.
     */
    staffEmailDue: boolean("staff_email_due").notNull().default(false),
    staffEmailClaimedAt: timestamp("staff_email_claimed_at", {
      withTimezone: true,
    }),
    staffEmailedAt: timestamp("staff_emailed_at", { withTimezone: true }),
  },
  (t) => [
    index("project_edit_log_project_idx").on(t.projectId, t.createdAt),
    // The sweep's whole read set, which is a handful of rows at most: every
    // due row is stamped within the quiet period and the cap of its save. The
    // predicate is literal SQL so the planner can prove the sweep's WHERE
    // implies it; a bound parameter would not.
    index("project_edit_log_staff_email_unsent_idx")
      .on(t.projectId, t.createdAt)
      .where(sql`staff_email_due and staff_emailed_at is null`),
  ]
);

/**
 * One row per AI review that reached Bedrock. It is both the rate limiter's
 * counter and the usage log: without the token columns there is no way to
 * answer what a reasoning-effort change costs.
 *
 * `project_id` is nullable because a review from the submission page has no
 * project yet, which is the whole point of allowing one.
 *
 * FK rules: `user_id` cascades because this is metering scoped to an account,
 * not authorship, and restricting it would block deleting a user over a rate
 * limit counter. `project_id` nulls out because deleting a project should not
 * erase the record that money was spent.
 */
export const aiReviewUsage = pgTable(
  "ai_review_usage",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .references(() => user.id, { onDelete: "cascade" })
      .notNull(),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    /**
     * Which paid feature the row meters: `review` (the proposer's writing
     * assistant) or `scope` (the staff scope assessment, #61). Each has its
     * own limit pair, and this is the only place spend per feature is
     * attributable; #34 keeps AI usage off its dashboard.
     */
    feature: text("feature").notNull().default("review"),
    model: text("model").notNull(),
    reasoningEffort: text("reasoning_effort").notNull(),
    inputTokens: integer("input_tokens"),
    reasoningTokens: integer("reasoning_tokens"),
    outputTokens: integer("output_tokens"),
    reviewedFieldCount: integer("reviewed_field_count"),
    outcome: text("outcome").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  // The only shape the limiter queries: this user, within a time window.
  (t) => [index("ai_review_usage_user_idx").on(t.userId, t.createdAt)]
);

/**
 * The last attempt to write each of a project's AI outputs, and how it ended
 * (#631), so staff can tell "failed" from "no attempt on record". One row per
 * project and kind, overwritten by each attempt; the last success is the
 * output's own `*_updated_at` on `projects`.
 *
 * Not `ai_review_usage`, which counts model calls for the limiter: a
 * `superseded` write is a successful call that stored nothing, and a failed
 * row write is a failure with no failed call. Written by
 * `recordAiRefresh` in `src/server/_internal/project-ai-refreshes.ts`, which
 * says which outcomes are recorded and why. No user column: who pressed
 * Regenerate is already in `ai_review_usage`.
 */
export const projectAiRefreshes = pgTable(
  "project_ai_refreshes",
  {
    projectId: uuid("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    kind: text("kind").$type<AiRefreshKind>().notNull(),
    trigger: text("trigger").$type<AiRefreshTrigger>().notNull(),
    outcome: text("outcome").$type<AiRefreshOutcome>().notNull(),
    attemptedAt: timestamp("attempted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.kind] })]
);

/**
 * One row per sign-in code this app has mailed (#554, #576).
 *
 * The per-recipient cap on codes, which is the brute force control on the
 * emailed code (ADR-0047): Better Auth's three guesses reset on every resend,
 * so what bounds guessing is how many codes an address can be sent. Per
 * RECIPIENT rather than per sender, because the sender's address says nothing
 * about whose inbox is being filled and campus NAT makes it meaningless anyway
 * (ADR-0039). It was built for verification links and a duplicate-sign-up
 * notice, both gone with the password; ADR-0046 is the decision.
 *
 * An address and a timestamp, which ADR-0036 and #513 already cover. Rows are
 * pruned per recipient by `reserveVerificationMail` rather than by a scheduled
 * sweep.
 */
export const verificationSends = pgTable(
  "verification_sends",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** Lowercased by `reserveVerificationMail`, never by the database. */
    email: text("email").notNull(),
    /**
     * Which message, from `VerificationMailKind`. Only `sign-in-code` is
     * written now; kinds are metered apart, and ADR-0046 records why sharing
     * one budget between them was wrong.
     */
    kind: text("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  // The only shape the cap queries: one recipient and one kind, in a window.
  (t) => [
    index("verification_sends_recipient_idx").on(t.email, t.kind, t.createdAt),
  ]
);

/**
 * The public search params a traffic event recorded: the matched public
 * route's validated search, so only keys its schema defines. Values are what
 * those schemas produce, strings, numbers, booleans, null and string arrays.
 */
export type TrafficSearch = Record<
  string,
  string | number | boolean | null | string[]
>;

export const trafficEventKindEnum = pgEnum("traffic_event_kind", [
  "view",
  "search",
]);
export const trafficDeviceEnum = pgEnum("traffic_device", [
  "desktop",
  "mobile",
  "tablet",
]);

/**
 * One row per page view or search change on a public route, written by the
 * traffic writer (#591) and read only as aggregates on `/admin/traffic`.
 *
 * No user id, no address, no raw user agent: the visitor hash is the only
 * identity, and its daily salt is discarded (ADR-0048). No foreign keys,
 * because nothing references these rows and a project's views join on
 * `pathname` at query time. Visits are derived at query time, never stored.
 * No retention limit yet (#18).
 */
export const trafficEvents = pgTable(
  "traffic_events",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * The office's local date of `occurred_at`, computed by Postgres. A visit
     * never crosses local midnight, so visits are placed per day, and the
     * rollup reads one day from the index on it rather than converting
     * every row (#592). Never written by the traffic writer. The zone is a
     * literal because a generated column cannot take a parameter;
     * `src/test/traffic-filters.test.ts` holds it to `OFFICE_TIME_ZONE`.
     */
    day: date("day").generatedAlwaysAs(
      sql`(occurred_at AT TIME ZONE 'America/Los_Angeles')::date`
    ),
    kind: trafficEventKindEnum("kind").notNull(),
    visitorHash: text("visitor_hash").notNull(),
    pathname: text("pathname").notNull(),
    search: jsonb("search").$type<TrafficSearch>(),
    referrerHost: text("referrer_host"),
    previousPath: text("previous_path"),
    country: text("country"),
    browser: text("browser"),
    os: text("os"),
    device: trafficDeviceEnum("device"),
  },
  (t) => [
    index("traffic_events_occurred_at_idx").on(t.occurredAt),
    // The rollup's visit walk (#592): one local day, then each visitor's
    // events in time order, which is the order its window wants.
    index("traffic_events_visit_idx").on(t.day, t.visitorHash, t.occurredAt),
    index("traffic_events_pathname_idx").on(t.pathname, t.occurredAt),
  ]
);

/**
 * The visitor hash's daily salt: one row, replaced on the first traffic
 * event of each local day and never archived (ADR-0048).
 *
 * UNLOGGED, which Drizzle cannot declare, so migration 0037 says
 * `CREATE UNLOGGED TABLE` by hand. Postgres never
 * writes an unlogged table to the WAL, so RDS backups and point-in-time
 * restores bring it back empty, and `TRUNCATE` unlinks the old data file.
 * A crash or failover also empties it, which starts a new salt mid-day.
 */
export const trafficSalt = pgTable(
  "traffic_salt",
  {
    id: smallint("id").primaryKey(),
    day: date("day").notNull(),
    salt: text("salt").notNull(),
  },
  (t) => [check("traffic_salt_single_row", sql`${t.id} = 1`)]
);

/**
 * One row per visit of a closed day, derived from `traffic_events` and
 * written only by `rollUpTrafficVisits` when `/admin/traffic` loads
 * (ADR-0050). Deriving 90 days of visits on every load missed the page's
 * 200 ms budget at a million events; a closed day's events never change, so
 * its visits are computed once. Today is still derived live.
 *
 * Holds no visitor hash and no address: what a report needs about a visit,
 * and nothing that could join it to another. Safe to truncate at any time,
 * which is also how a change to the visit definition is applied: the next
 * load rebuilds every day.
 */
export const trafficVisits = pgTable(
  "traffic_visits",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    day: date("day").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    events: integer("events").notNull(),
    views: integer("views").notNull(),
    /** The visitor's first visit of the day: counts distinct visitors. */
    firstOfDay: boolean("first_of_day").notNull(),
    /** The pathname of the visit's first `view`, null when it had none. */
    entryPath: text("entry_path"),
    entryReferrer: text("entry_referrer"),
    country: text("country"),
    browser: text("browser"),
    device: trafficDeviceEnum("device"),
    /** Each pathname the visit viewed, beside how many times, in step. */
    pages: text("pages").array().notNull(),
    pageViews: integer("page_views").array().notNull(),
    /** The public listings the visit reached, as pathnames. */
    listings: text("listings").array().notNull(),
    /** Each listing filter the visit set at least once, as `listing:key`. */
    filters: text("filters").array().notNull(),
  },
  (t) => [index("traffic_visits_day_idx").on(t.day)]
);
