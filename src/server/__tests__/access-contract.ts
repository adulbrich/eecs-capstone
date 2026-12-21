/**
 * What every `createServerFn` endpoint is supposed to allow.
 *
 * There is no global middleware. Each endpoint is independently HTTP-reachable
 * and carries its own authorization or carries none, and the gate is spelled
 * three ways: `requireUser()` inside the impl, a file-local `getViewer()` or
 * `readSession()` delegating to an `*As(viewer, ...)` that decides, or
 * deliberately absent because the data is public catalog. Those three are
 * indistinguishable to a grep, which is how `getProgram` and
 * `listEligibleInstructors` returned every admin's and instructor's id, name,
 * email and role to anonymous callers for three months (#103, #108).
 *
 * So the level is declared here rather than detected from code shape.
 * `access-contract.test.ts` fails if a use of `createServerFn` cannot be
 * parsed, if an endpoint exists with no line, if a line names an endpoint that
 * does not exist, or if the set declared `public` changes.
 *
 * Adding an endpoint means adding its line. Answer what it should allow. Do
 * not copy the level of the entry above it.
 *
 * Two constraints the notes carry, because they are what the levels protect
 * rather than properties of the levels themselves:
 *
 * - `proposerEmail` is the private link key. It joins a project to an account
 *   that may not exist yet, so it is an address someone was invited by rather
 *   than one they published. Stripped from public reads; the endpoints that
 *   return it are staff or above.
 * - `contactEmail` is a separate, manually entered, publicly visible field.
 *
 * The two are easy to confuse and confusing them fails in one direction only,
 * so the notes name which is which wherever both are in play.
 */

export type AccessLevel =
  /** Reachable with no session at all. */
  | "public"
  /** Any signed-in user. The rows are scoped to that viewer. */
  | "authenticated"
  /** The project's proposer, or any staff member. */
  | "owner-or-staff"
  /** `assertStaff`, or an equivalent `isStaff` check. */
  | "staff"
  /** `assertAdmin`. Narrower than staff: `role === "admin"` exactly. */
  | "admin";

interface AccessDeclaration {
  level: AccessLevel;
  /**
   * Where the decision is actually made, when it is not the `*As` seam the
   * handler calls, and anything a reader would otherwise have to open the file
   * to learn.
   */
  note?: string;
}

/**
 * Shared because two endpoints return the same projection, and this file's one
 * proven failure mode is a note drifting from the code it describes. Two copies
 * of a claim this specific is two chances to correct only one of them.
 */
const PUBLIC_ITEM_VIEW_NOTE =
  "The projection branches on isStaff, not on having a session, so anonymous and signed-in non-staff callers get the same public view and only staff see more. publicItemView omits holder identity, serial, label, location and notes. getInventoryItemDetail withholds two things more: the staff branch returns the status history, joined to user.name, where the public branch returns an empty array, and a hasRequestHistory flag that exists only on the staff branch.";

export const ACCESS_CONTRACT: Record<string, AccessDeclaration> = {
  "server/account.ts:deleteAccount": {
    level: "authenticated",
    note: "Scoped to the session user and takes no id: a person can delete only their own account. Anonymizes the row in place and deletes only what a real DELETE would cascade; see _internal/account.ts. The admin-executed version is #29 and does not exist yet.",
  },
  "server/account.ts:getAccountDeletionPreview": {
    level: "authenticated",
    note: "Scoped to the session user. Returns the held items that block deletion and the programs it will remove the person from, for the dialog to say before it acts.",
  },
  "server/admin.ts:getAdminStats": {
    level: "staff",
    note: "The two work-queue figures /admin shows. The overview counts moved to getAnalytics (#34); the pending-requests count is one query shared by both.",
  },
  "server/analytics.ts:getAnalytics": {
    level: "staff",
    note: "The staff dashboard over the app's own data. The new-users flow and the users-by-role breakdown are admin only and come back null for an instructor, matching the gate on the old userTotal.",
  },

  "server/bookmarks.ts:addBookmark": {
    level: "authenticated",
    note: "Also runs canSeeProject on the target, so a guessed draft id cannot be bookmarked.",
  },
  "server/bookmarks.ts:isBookmarked": { level: "authenticated" },
  "server/bookmarks.ts:listMyBookmarkIds": {
    level: "authenticated",
    note: "Scoped to the viewer. Returns project ids only, so the listing that renders a bookmark toggle per row makes one request instead of twenty.",
  },
  "server/bookmarks.ts:listMyBookmarks": {
    level: "authenticated",
    note: "Scoped to the viewer's own rows. Soft-deleted projects are dropped in SQL, and every remaining row is then filtered through canSeeProject, so the write-time gate cannot become a permanent capability. proposerId and deletedAt are selected for that check and dropped before the payload.",
  },
  "server/bookmarks.ts:removeBookmark": {
    level: "authenticated",
    note: "Scoped to the viewer, so the id alone cannot remove someone else's.",
  },

  "server/categories.ts:createCategory": { level: "staff" },
  "server/categories.ts:deleteCategory": { level: "staff" },
  "server/categories.ts:getCategory": {
    level: "staff",
    note: "Staff since #31, because it returns `description`, which is not public. Its one caller is the staff edit page.",
  },
  "server/categories.ts:listCategories": {
    level: "public",
    note: "Public catalog. No join to user. listCategoriesImpl projects CATALOG_COLUMNS by name, which leaves out the staff-only `description`; categories.integration.test.ts pins the exact key set.",
  },
  "server/categories.ts:listCategoriesWithUsage": { level: "staff" },
  "server/categories.ts:listCategoryTypes": {
    level: "public",
    note: "Public catalog. No join to user.",
  },
  "server/categories.ts:listProjectCategories": {
    level: "public",
    note: "canSeeProject gates the project inside listProjectCategoriesAs, so a draft's category names reach staff and the proposer only; published and archived are public. Its one caller, the staff categories section, sits on a page that loaded the project through a gated read, so the guard refuses a bare id, or a draft deleted after the page loaded. The project page reads the same rows from getProject.",
  },
  "server/categories.ts:setProjectCategories": {
    level: "staff",
    note: "assertStaff decides. The canSeeProject call after it cannot reject, because canSeeProject returns true for staff before it looks at anything else; the live second guard is the `if (!project)` above it. Do not read this as the checked-visibility shape addBookmark uses.",
  },
  "server/categories.ts:updateCategory": { level: "staff" },
  "server/categories.ts:getProjectCategorization": {
    level: "staff",
    note: "The last categorizer attempt on a project (#31). assertStaff decides.",
  },
  "server/categories.ts:regenerateProjectCategories": {
    level: "staff",
    note: "A paid model call that replaces a project's categories, metered per staff member under `categories`. assertStaff decides, before the limiter and the call.",
  },
  "server/categories.ts:countUncategorizedProjects": {
    level: "staff",
    note: "How many published or archived projects carry no category, for the backfill (#31). assertStaff decides.",
  },
  "server/categories.ts:categorizeNextProject": {
    level: "staff",
    note: "One step of the backfill: a paid model call that writes a published project's categories, metered against no one's limit (#31). assertStaff decides, before the call.",
  },
  "server/categories.ts:proposeCategoryCleanup": {
    level: "staff",
    note: "A paid model call over every project category that writes nothing but its usage row, metered per staff member under `categories` (#857). assertStaff decides, before the limiter and the call.",
  },
  "server/categories.ts:applyCategoryCleanup": {
    level: "staff",
    note: "Merges, renames, moves or retires project categories staff picked from a cleanup proposal (#857). assertStaff decides; every rule the tool put on the model is checked again against the current rows, since the changes arrive from the browser.",
  },
  "server/categories.ts:approveProposedCategory": {
    level: "staff",
    note: "Creates a category through createCategoryAs and adds it to the project. assertStaff decides; the type must already exist and not be Kind of work, since the proposal arrives from the browser.",
  },

  "server/comments.ts:addComment": {
    level: "owner-or-staff",
    note: "An internal comment additionally requires staff: a proposer cannot post one.",
  },
  "server/comments.ts:updateComment": {
    level: "owner-or-staff",
    note: "The same membership as addComment, and then narrower: authorship. A staff member may not edit a proposer's comment and a proposer may not edit staff's, so the level is the outer bound rather than the whole guard. Membership is not redundant with authorship, because a reassigned proposer still authored their old comments. The reply lock is the third gate, and it rides on the UPDATE.",
  },

  "server/interests.ts:getMyInterests": { level: "authenticated" },
  "server/interests.ts:saveMyInterests": { level: "authenticated" },

  "server/inventory.ts:addToCart": {
    level: "authenticated",
    note: "Any signed-in user may cart any item, but addToCartAs throws unless item.status is available. That check is the per-item rule: a retired or otherwise non-available item is hidden from non-staff by canReadInventoryItem, and the status guard is what stops one being carted by id. Do not remove it as redundant with the public catalog.",
  },
  "server/inventory.ts:approveRequestItem": { level: "staff" },
  "server/inventory.ts:approveRequestLines": {
    level: "staff",
    note: "The batch over approveRequestItemAs's path: the named lines are approved in ascending id order inside one transaction, and a line no longer pending fails the whole batch and names its item.",
  },
  "server/inventory.ts:cancelRequestItem": {
    level: "authenticated",
    note: "Requester only: the line's requesterId must equal the viewer. Staff cancel through transitionInventoryItem instead.",
  },
  "server/inventory.ts:createInventoryItem": { level: "staff" },
  "server/inventory.ts:getCart": { level: "authenticated" },
  "server/inventory.ts:getPickupContact": {
    level: "authenticated",
    note: "EMAIL_STAFF_INBOX only, the address every approval email already names to its recipient. Signed-in because the one page that shows it is.",
  },
  "server/inventory.ts:getInventoryItem": {
    level: "public",
    note: PUBLIC_ITEM_VIEW_NOTE,
  },
  "server/inventory.ts:getInventoryItemDetail": {
    level: "public",
    note: PUBLIC_ITEM_VIEW_NOTE,
  },
  "server/inventory.ts:hardDeleteInventoryItem": { level: "staff" },
  "server/inventory.ts:listAdminInventory": {
    level: "staff",
    note: "The wrapper reads the session and passes null when there is none, so assertStaff rejects anonymous callers.",
  },
  "server/inventory.ts:listInventory": {
    level: "public",
    note: PUBLIC_ITEM_VIEW_NOTE,
  },
  "server/inventory.ts:listInventoryCategories": {
    level: "public",
    note: "Public catalog. No join to user.",
  },
  "server/inventory.ts:listInventoryItemEditLog": {
    level: "staff",
    note: "The item's edit log, staff by the same rule as listProjectEditLog: it names who edited the item and which fields they touched, joining user for the name since #467. Both logs select the same five columns and leave oldValues and newValues behind. The item's carry notes, serial and location and nothing renders them; the project's load per row through getProjectEditLogValues (#839). Never on the public item page.",
  },
  "server/inventory.ts:listInventoryRequests": { level: "staff" },
  "server/inventory.ts:listMyItems": {
    level: "authenticated",
    note: "Scoped to the viewer. Only a verified address may claim a hold.",
  },
  "server/inventory.ts:rejectRequestItem": { level: "staff" },
  "server/inventory.ts:removeFromCart": { level: "authenticated" },
  "server/inventory.ts:submitCart": { level: "authenticated" },
  "server/inventory.ts:transitionInventoryItem": {
    level: "staff",
    note: "transitionInventoryItemAs calls assertStaff before composing the pickup window, and transitionItem checks again through assertAuthorized (src/lib/inventory-workflow.ts). The schema deliberately omits `authority` so a signed-in user cannot supply one. See the transitionSchema docblock.",
  },
  "server/inventory.ts:updateInventoryItem": { level: "staff" },

  "server/inventory-custom.ts:cancelCustomLine": {
    level: "authenticated",
    note: "Requester only: assertCustomLineTransition in src/lib/inventory-custom-workflow.ts compares the envelope's userId to the viewer, and refuses staff too. Pending or sourcing only.",
  },
  "server/inventory-custom.ts:fulfillCustomLine": {
    level: "staff",
    note: "Links items that already exist and, by default, reserves each to the requester through transitionItem with the notification silenced; one fulfill notice is written instead. Items locked in ascending id order; any item not available fails the whole call and is named.",
  },
  "server/inventory-custom.ts:rejectCustomLine": {
    level: "staff",
    note: "Reason required; it reaches the requester as outcome_note and in the notification. Legal from pending or sourcing, unlike a request line.",
  },
  "server/inventory-custom.ts:startSourcingCustomLine": {
    level: "staff",
    note: "Writes reviewed_by and reviewed_at once, on this first decision, and notifies the requester with the sourcing note.",
  },
  "server/inventory-custom.ts:submitCustomRequest": {
    level: "authenticated",
    note: "Scoped to the session user: the envelope is theirs. Writes no item line, so an inventory_requests row no longer implies one exists.",
  },
  "server/inventory-custom.ts:updateSourcingNote": {
    level: "staff",
    note: "The one endpoint that is not a transition: rewrites sourcing_note while the line is sourcing and notifies the requester. It never touches the request's own fields.",
  },
  "server/inventory.ts:uploadInventoryImage": { level: "staff" },

  "server/notifications.ts:getMyNotifications": { level: "authenticated" },
  "server/notifications.ts:listMyNotifications": {
    level: "public",
    note: "Stale-tab stub from before #729: returns { rows: [] }, the old shape, and reads neither the session nor the database. Remove in #774.",
  },
  "server/notifications.ts:markAllRead": { level: "authenticated" },
  "server/notifications.ts:markRead": { level: "authenticated" },
  "server/notifications.ts:unreadCount": {
    level: "public",
    note: "Stale-tab stub from before #729: returns { count: 0 }, the old shape, and reads neither the session nor the database. Remove in #774.",
  },

  "server/profile.ts:updateProfile": {
    level: "authenticated",
    note: "Writes the viewer's own row only; the id comes from the session, never from the input.",
  },

  "server/programs.ts:addProgramInstructor": { level: "staff" },
  "server/programs.ts:createProgram": { level: "staff" },
  "server/programs.ts:deleteProgram": { level: "staff" },
  "server/programs.ts:getProgram": {
    level: "staff",
    note: "Joins instructor accounts. Was unauthenticated until #103.",
  },
  "server/programs.ts:listEligibleInstructors": {
    level: "staff",
    note: "Returns instructor id, name, email and role. Was unauthenticated until #103.",
  },
  "server/programs.ts:listPrograms": {
    level: "public",
    note: "Public because this does not join `user`, which is what separates it from getProgram, and because listProgramsImpl projects the six public columns by name: `term_count` is staff-only and stays out. programs.integration.test.ts pins the exact key set.",
  },
  "server/programs.ts:listProgramsWithInstructors": {
    level: "staff",
    note: "The admin index's read. Joins `user` for instructor names, which is what listPrograms must never do, so it is a separate endpoint gated like getProgram rather than a widening of the public one.",
  },
  "server/programs.ts:removeProgramInstructor": { level: "staff" },
  "server/scope-assessment.ts:assessProjectScope": {
    level: "staff",
    note: "A paid Bedrock call that writes the verdict onto the project and returns it. Only staff: the assessment never reaches the proposer or the public payload, and it is metered under its own limit pair (#61).",
  },
  "server/scope-assessment.ts:getScopeAssessment": {
    level: "staff",
    note: "Reads the stored verdict and whether the project's text has moved since. The three columns are absent from projectDetailView, so this and assessProjectScope are the only endpoints that return them.",
  },
  "server/programs.ts:updateProgram": { level: "staff" },

  "server/rubric-test.ts:gradeRubricSubmission": {
    level: "staff",
    note: "A paid Bedrock call per PDF on the model and effort staff picked, from an allowlist. Writes nothing but its `rubric-test` usage row, which has no limit: staff only is the whole bound on spend.",
  },
  "server/rubric-test.ts:reviewRubricGrade": {
    level: "staff",
    note: "The second paid call per PDF, on the review model and effort staff picked, checking first-pass scores the browser sends back. Metered and gated like gradeRubricSubmission.",
  },
  "server/rubric-test.ts:generateCannedComments": {
    level: "staff",
    note: "One paid call per click that sends the rubric alone, no PDF, and returns draft comments staff review before any grading uses them. Metered and gated like gradeRubricSubmission.",
  },

  "server/similarity.ts:getSimilarity": {
    level: "staff",
    note: "Whether the project's embedding is stored, when, and the last attempt at it (#631). Never the vector itself.",
  },
  "server/similarity.ts:recomputeSimilarity": {
    level: "staff",
    note: "Reruns the project's embedding writer and records a staff attempt (#631). A Bedrock call, but unmetered: a Titan embedding costs a fraction of a cent, and staff-only is what bounds it.",
  },

  "server/social-summary.ts:getSocialSummary": {
    level: "staff",
    note: "The summary text itself is public through projectDetailView, since it is the page's og:description. What this adds is the bookkeeping beside it: when it was written and whether a human wrote it, from three columns absent from projectDetailView (#498), and the last attempt at writing it, from project_ai_refreshes (#631).",
  },
  "server/social-summary.ts:regenerateSocialSummary": {
    level: "staff",
    note: "A paid Bedrock call that overwrites the stored summary and clears the manual mark. Only staff, and metered under its own limit pair. The automatic generation on publish and on edit is not this endpoint and is not metered: it has no user to attribute to (#498).",
  },
  "server/social-summary.ts:saveSocialSummary": {
    level: "staff",
    note: "Writes staff wording and sets socialSummaryIsManual, which stops the automatic refresh overwriting it. Staff-only because the text is published under the university's name, so correcting it is a review action rather than an owner action.",
  },

  "server/project-review.ts:reviewProject": {
    level: "authenticated",
    note: "Narrows to owner-or-staff only when a project id is supplied: reviewProjectAs runs canEditProject inside `if (input.projectId)`, and the id is optional because the submission page reviews a proposal with no row yet. With no id the gate is requireUser() plus assertWithinLimit under the review feature, which is what bounds spend on a paid endpoint now that ownership no longer does.",
  },

  "server/projects-queries.ts:exportAdminProjects": {
    level: "staff",
    note: "Reads adminProjectSummarySelect, which carries proposer identity, the mentor address and name, and contactEmail, and then adds `notes` in its own select rather than through the shared one. `notes` is the staff-only field this gate exists for, and adding it here is what keeps it out of the listing that shares the projection.",
  },
  "server/projects-queries.ts:getProject": {
    level: "public",
    note: "canSeeProject decides, so a draft 404s for a stranger. Status history and staff fields are withheld separately. The projection carries contactEmail, which is manually entered and publicly visible by design, and must never carry proposerEmail. The project's category names ride the same payload, read after the canSeeProject gate, so a hidden project returns none (#726). So does bookmarkCount, public for every viewer on a published project (#906, ADR-0072): a number from bookmarksPerProject, never a user, and null unless the project is published and not soft-deleted.",
  },
  "server/projects-queries.ts:getSimilarProjects": {
    level: "public",
    note: "The project page's similar-projects list (#614). canSeeProject gates the viewed project, so a draft or a soft-deleted id answers an empty list, and every returned row is published, accepting applicants and not deleted. It returns an id, a title and a plain excerpt; the vectors and the distance stay in Postgres.",
  },
  "server/projects-queries.ts:getProposerForEdit": {
    level: "staff",
    note: "The endpoint that exists to return proposerEmail, the private link key that joins a project to an account which may not exist yet. Staff only, and it must not widen: leaking it exposes the address a proposer was invited by, not one they chose to publish.",
  },
  "server/projects-queries.ts:getProjectMentorship": {
    level: "staff",
    note: "Returns mentorEmail and the resolved mentor name. Nothing about the mentor is public (#336, #402): no public payload carries a mentor field.",
  },
  "server/projects-queries.ts:getProjectPrograms": {
    level: "staff",
    note: "The staff panel's Programs and teams section reads its own record (#762): the programs, teamsSupported and acceptingApplicants. All three are public on the project page; staff only because the staff panel is the only caller.",
  },
  "server/projects-queries.ts:listAdminProjects": {
    level: "staff",
    note: "Reads adminProjectListSelect, the staff projection less its six prose columns (#482), so it still carries proposerEmail, mentorEmail and contactEmail. Staff is what keeps the first two out of a public read; the search matches both addresses and the mentor's resolved name, so a public caller could not have them by inference either.",
  },
  "server/projects-queries.ts:listMentoredProjects": {
    level: "authenticated",
    note: "Scoped to the projects whose mentor_email matches the viewer's own address, and reads projectSummarySelect, which carries nothing about the mentor (#380).",
  },
  "server/projects-queries.ts:listMyProjects": {
    level: "authenticated",
    note: "Scoped to the viewer's own proposals.",
  },
  "server/projects-queries.ts:listProjectComments": {
    level: "public",
    note: "canSeeProject gates the project, then filterCommentsForViewer withholds internal comments from the proposer and everything from a stranger.",
  },
  "server/projects-queries.ts:getProjectEditLogValues": {
    level: "staff",
    note: "One edit log row's oldValues and newValues, which hold private notes and whole markdown fields, so staff only, by assertStaff inside getProjectEditLogValuesAs. Loaded per row when staff open it in the panel, so listProjectEditLog can keep leaving them behind (#839).",
  },
  "server/projects-queries.ts:listProjectEditLog": {
    level: "staff",
    note: "Gated by assertStaff inside listProjectEditLogAs, which the Impl the handler calls wraps around getViewer(). One of the seven endpoints #108 found a guard-name grep could not see. Since #467 it joins user for the editor name and selects five columns rather than the row, leaving oldValues and newValues to getProjectEditLogValues.",
  },

  "server/projects.ts:approveProject": {
    level: "staff",
    note: "The endpoint gate is owner-or-staff, but only staff may reach `approved` in the TRANSITIONS table in src/lib/project-workflow.ts, which is where this is enforced.",
  },
  "server/projects.ts:archiveProject": {
    level: "staff",
    note: "Enforced by TRANSITIONS in src/lib/project-workflow.ts, not by the endpoint gate.",
  },
  "server/projects.ts:batchTransitionProjects": {
    level: "staff",
    note: "batchTransitionAs calls assertStaff itself; the schema limits the target to the two batch targets.",
  },
  "server/projects.ts:createProject": {
    level: "authenticated",
    note: "Any signed-in user may propose, and the creator is the proposer, staff included. Staff reassign afterwards through updateProjectProposer.",
  },
  "server/projects.ts:duplicateProject": {
    level: "owner-or-staff",
    note: "Published and archived projects only, by canDuplicateProject. The copy keeps the original's proposer whoever asks, so staff gain no project by it; sendEmail is honoured for staff only.",
  },
  "server/projects.ts:forceSetProjectStatus": {
    level: "staff",
    note: "Bypasses the transition rules, so it is gated on staff directly rather than through the workflow table.",
  },
  "server/projects.ts:hardDeleteProject": { level: "owner-or-staff" },
  "server/projects.ts:performTransition": {
    level: "owner-or-staff",
    note: "The generic entry point. Which transitions each role may make is decided by TRANSITIONS in src/lib/project-workflow.ts.",
  },
  "server/projects.ts:publishProject": {
    level: "staff",
    note: "Enforced by TRANSITIONS in src/lib/project-workflow.ts, not by the endpoint gate.",
  },
  "server/projects.ts:requestChanges": {
    level: "staff",
    note: "Enforced by TRANSITIONS in src/lib/project-workflow.ts, not by the endpoint gate.",
  },
  "server/projects.ts:restoreArchived": {
    level: "staff",
    note: "Enforced by TRANSITIONS in src/lib/project-workflow.ts, not by the endpoint gate.",
  },
  "server/projects.ts:restoreProject": { level: "staff" },
  "server/projects.ts:returnToDraft": {
    level: "owner-or-staff",
    note: "submitted to draft is open to both roles in TRANSITIONS.",
  },
  "server/projects.ts:softDeleteProject": { level: "staff" },
  "server/projects.ts:submitProject": {
    level: "owner-or-staff",
    note: "draft or changes_requested to submitted is open to both roles in TRANSITIONS.",
  },
  "server/projects.ts:updateProject": { level: "owner-or-staff" },
  "server/projects.ts:updateProjectMentorship": {
    level: "staff",
    note: "The only writer of mentorEmail, which is the whole of mentorship (#402). The key does not exist on ProjectInput, so updateProject cannot reach it; this endpoint is what keeps it staff-only.",
  },
  "server/projects.ts:updateProjectPrograms": {
    level: "staff",
    note: "The only writer of project_programs (#450, #462, ADR-0026, ADR-0028) beside duplicateProject, which copies the original's. The key never entered ProjectInput, so updateProject cannot reach it and a proposer has no endpoint that moves their own project between programs; createProject writes no join rows, so a project made from the form arrives unplaced.",
  },
  "server/projects.ts:updateProjectProposer": {
    level: "staff",
    note: "The only endpoint that changes proposerEmail and proposerId on an existing project, and studentProposed since #336. Outside it, a claim sets proposerId and closing an account clears proposerEmail. None of the keys is on ProjectInput, so updateProject cannot reach them; proposerId is derived from the address here, never taken from the client (ADR-0007).",
  },

  "server/search.ts:listProjectFilterOptions": {
    level: "public",
    note: "The listing's filter options: project categories through listCategoriesImpl and programs through listProgramsImpl, unchanged, so the key-set pins on those two are its enforcement. Cached per task for up to a minute (ADR-0051); nothing in it depends on the viewer, so one cached value serves everyone.",
  },
  "server/search.ts:searchProjects": {
    level: "public",
    note: "The public listing. The viewer id picks the ordering when no sort is sent (#424), and the order decides which page a row lands on, so a member with a vector and a visitor see the same set paginated differently. It still hides and reveals nothing: no row turns on who is asking.",
  },

  "server/traffic.ts:getTraffic": {
    level: "staff",
    note: "The site traffic reports (#592): aggregates only, never a visitor hash or one visitor's events. Also fills traffic_visits for any day that has closed, so a staff load is what advances the rollup (ADR-0050).",
  },

  "server/uploads.ts:clearAvatar": { level: "authenticated" },
  "server/uploads.ts:uploadAvatar": {
    level: "authenticated",
    note: "The storage key puts the user id off the resolved session in the path, under avatars, so a viewer can only overwrite their own avatar. Not the session id: those are different values.",
  },
  "server/uploads.ts:uploadProjectImage": { level: "owner-or-staff" },

  "server/users.ts:banUser": { level: "admin" },
  "server/users.ts:exportMentors": { level: "staff" },
  "server/users.ts:exportUsers": {
    level: "admin",
    note: "Every user column except authentication material: nothing from account or session is joined.",
  },
  "server/users.ts:getUser": {
    level: "admin",
    note: "Gated in getUserForCurrentUser, not in getUserImpl, which is exported ungated and selects the whole user row rather than naming columns. That is the shape #103 shipped in, and the widest projection in this file.",
  },
  "server/users.ts:listMentors": { level: "staff" },
  "server/users.ts:listUsers": {
    level: "admin",
    note: "Gated in listUsersForCurrentUser, not in listUsersImpl, which is exported and ungated. The /admin/users routes require role === admin exactly, where most admin routes accept staff.",
  },
  "server/users.ts:lookupUserByEmail": { level: "staff" },
  "server/users.ts:searchUsers": { level: "staff" },
  "server/users.ts:setUserMentorStatus": { level: "staff" },
  "server/users.ts:setUserRole": { level: "admin" },
  "server/users.ts:unbanUser": { level: "admin" },

  // Not under src/server. It is still an independently reachable endpoint, and
  // leaving it out is how the count came to 86 when it was 87.
  "lib/auth-guards.ts:getSession": {
    level: "public",
    note: "Returns the caller's own user, never the session row, or null when there is none. Public because asking who you are cannot leak someone else: the answer is derived from the request's own cookies.",
  },
};
