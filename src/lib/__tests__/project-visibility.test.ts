import { describe, expect, it } from "vitest";
import type { ProjectRow, VisibleProject } from "../project-visibility";
import {
  canDuplicateProject,
  canEditProject,
  canSeePrivateNotes,
  canSeeProject,
  canSeeStatusHistory,
  canWritePrivateNotes,
  filterCommentsForViewer,
  projectDetailView,
} from "../project-visibility";
import type { Viewer } from "../viewer";
import { isStaff } from "../viewer";
import { PROJECT_STATUSES } from "../vocabularies";

const anon: Viewer = null;
const other: Viewer = { id: "u-other", role: "user" };
const owner: Viewer = { id: "u-owner", role: "user" };
const instructor: Viewer = { id: "u-staff", role: "instructor" };
const admin: Viewer = { id: "u-admin", role: "admin" };

function p(overrides: Partial<VisibleProject>): VisibleProject {
  return {
    id: "p1",
    proposerId: "u-owner",
    status: "draft",
    deletedAt: null,
    notes: "internal notes",
    ...overrides,
  } as VisibleProject;
}

describe("isStaff", () => {
  it("is true for admin", () => expect(isStaff(admin)).toBe(true));
  it("is true for instructor", () => expect(isStaff(instructor)).toBe(true));
  it("is false for user", () => expect(isStaff(other)).toBe(false));
  it("is false for anonymous", () => expect(isStaff(anon)).toBe(false));
});

describe("canSeeProject", () => {
  it("anon sees published and archived, non-deleted", () => {
    expect(canSeeProject(p({ status: "published" }), anon)).toBe(true);
    expect(canSeeProject(p({ status: "archived" }), anon)).toBe(true);
    expect(canSeeProject(p({ status: "draft" }), anon)).toBe(false);
    expect(canSeeProject(p({ status: "submitted" }), anon)).toBe(false);
    expect(
      canSeeProject(p({ status: "published", deletedAt: new Date() }), anon)
    ).toBe(false);
    expect(
      canSeeProject(p({ status: "archived", deletedAt: new Date() }), anon)
    ).toBe(false);
  });

  it("owner sees own in any non-deleted status", () => {
    expect(canSeeProject(p({ status: "draft" }), owner)).toBe(true);
    expect(canSeeProject(p({ status: "archived" }), owner)).toBe(true);
    expect(
      canSeeProject(p({ status: "draft", deletedAt: new Date() }), owner)
    ).toBe(false);
  });

  it("non-owner non-staff user sees published and archived, non-deleted", () => {
    expect(canSeeProject(p({ status: "published" }), other)).toBe(true);
    expect(canSeeProject(p({ status: "archived" }), other)).toBe(true);
    expect(canSeeProject(p({ status: "submitted" }), other)).toBe(false);
  });

  it("staff sees everything including soft-deleted", () => {
    expect(canSeeProject(p({ status: "draft" }), admin)).toBe(true);
    expect(
      canSeeProject(p({ status: "published", deletedAt: new Date() }), admin)
    ).toBe(true);
    expect(canSeeProject(p({ status: "draft" }), instructor)).toBe(true);
  });
});

describe("canSeeStatusHistory", () => {
  it("is visible to staff and the proposer only", () => {
    expect(canSeeStatusHistory(p({ status: "published" }), admin)).toBe(true);
    expect(canSeeStatusHistory(p({ status: "published" }), instructor)).toBe(
      true
    );
    expect(canSeeStatusHistory(p({ status: "published" }), owner)).toBe(true);
    expect(canSeeStatusHistory(p({ status: "published" }), other)).toBe(false);
    expect(canSeeStatusHistory(p({ status: "published" }), anon)).toBe(false);
    expect(canSeeStatusHistory(p({ status: "archived" }), anon)).toBe(false);
  });
});

describe("canEditProject", () => {
  it("anon cannot edit", () => {
    expect(canEditProject(p({ status: "draft" }), anon)).toBe(false);
  });

  it("owner can edit own in non-archived non-deleted statuses", () => {
    expect(canEditProject(p({ status: "draft" }), owner)).toBe(true);
    expect(canEditProject(p({ status: "submitted" }), owner)).toBe(true);
    expect(canEditProject(p({ status: "archived" }), owner)).toBe(false);
    expect(
      canEditProject(p({ status: "draft", deletedAt: new Date() }), owner)
    ).toBe(false);
  });

  it("non-owner non-staff cannot edit", () => {
    expect(canEditProject(p({ status: "draft" }), other)).toBe(false);
  });

  it("staff can edit any non-deleted", () => {
    expect(canEditProject(p({ status: "draft" }), admin)).toBe(true);
    expect(canEditProject(p({ status: "archived" }), admin)).toBe(true);
  });

  it("staff cannot edit a soft-deleted project (must restore first)", () => {
    expect(
      canEditProject(p({ status: "draft", deletedAt: new Date() }), admin)
    ).toBe(false);
  });
});

describe("canDuplicateProject", () => {
  it.each(PROJECT_STATUSES)("decides %s for every viewer", (status) => {
    const ran = status === "published" || status === "archived";
    expect(canDuplicateProject(p({ status }), admin)).toBe(ran);
    expect(canDuplicateProject(p({ status }), instructor)).toBe(ran);
    expect(canDuplicateProject(p({ status }), owner)).toBe(ran);
    expect(canDuplicateProject(p({ status }), other)).toBe(false);
    expect(canDuplicateProject(p({ status }), anon)).toBe(false);
  });

  it("refuses a soft-deleted project to everyone", () => {
    for (const status of ["published", "archived"]) {
      const deleted = p({ deletedAt: new Date(), status });
      for (const viewer of [admin, instructor, owner, other, anon]) {
        expect(canDuplicateProject(deleted, viewer)).toBe(false);
      }
    }
  });

  it("does not take a project with no proposer for anyone's own", () => {
    const orphan = p({ proposerId: null, status: "archived" });
    expect(canDuplicateProject(orphan, other)).toBe(false);
    expect(canDuplicateProject(orphan, admin)).toBe(true);
  });
});

describe("canSeePrivateNotes", () => {
  it("is true for staff", () => {
    expect(canSeePrivateNotes(p({}), admin)).toBe(true);
    expect(canSeePrivateNotes(p({}), instructor)).toBe(true);
  });

  it("is true for the proposer, who wrote them", () => {
    expect(canSeePrivateNotes(p({}), owner)).toBe(true);
  });

  it("is false for other signed-in users and anonymous viewers", () => {
    expect(canSeePrivateNotes(p({}), other)).toBe(false);
    expect(canSeePrivateNotes(p({}), anon)).toBe(false);
  });

  it("stays private on a published project", () => {
    expect(canSeePrivateNotes(p({ status: "published" }), other)).toBe(false);
    expect(canSeePrivateNotes(p({ status: "published" }), anon)).toBe(false);
  });
});

describe("canWritePrivateNotes", () => {
  it("matches read access: staff and the proposer", () => {
    expect(canWritePrivateNotes(p({}), admin)).toBe(true);
    expect(canWritePrivateNotes(p({}), owner)).toBe(true);
    expect(canWritePrivateNotes(p({}), other)).toBe(false);
    expect(canWritePrivateNotes(p({}), anon)).toBe(false);
  });
});

const DETAIL_KEYS = [
  "acceptingApplicants",
  "contactEmail",
  "contactName",
  "deletedAt",
  "description",
  "id",
  "imageUrl",
  "isSponsored",
  "licenseRestrictions",
  "minQualifications",
  "notes",
  "objectives",
  "prefQualifications",
  "problemStatement",
  "programs",
  "requiresNdaIp",
  "socialSummary",
  "status",
  "studentProposed",
  "teamsSupported",
  "title",
  "url",
];

function row(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    ...p({}),
    title: "A project",
    description: "d",
    problemStatement: "ps",
    objectives: "o",
    minQualifications: "min",
    prefQualifications: "pref",
    url: "https://x.test",
    contactEmail: "contact@x.test",
    contactName: "Contact",
    imageUrl: "projects/x.webp",
    licenseRestrictions: "none",
    teamsSupported: 2,
    programs: [
      {
        id: "prog-1",
        courseId: "CS 461",
        courseName: "Software Engineering Project",
      },
    ],
    mentorEmail: "mentor@x.test",
    studentProposed: false,
    acceptingApplicants: true,
    socialSummary: "A one-line summary",
    ...overrides,
  } as ProjectRow;
}

describe("projectDetailView", () => {
  const withPrivate = row({
    notes: "secret",
    proposerEmail: "who@x.com",
    status: "published",
  });

  it("carries notes for staff and for the proposer", () => {
    expect(projectDetailView(withPrivate, admin).notes).toBe("secret");
    expect(projectDetailView(withPrivate, owner).notes).toBe("secret");
  });

  it("nulls notes for anyone else", () => {
    expect(projectDetailView(withPrivate, other).notes).toBeNull();
    expect(projectDetailView(withPrivate, anon).notes).toBeNull();
  });

  it("names every field it returns", () => {
    // Built field by field rather than by nulling a copy of the row, which is
    // why a new column on projects cannot ride the public payload.
    expect(Object.keys(projectDetailView(withPrivate, admin)).sort()).toEqual(
      DETAIL_KEYS
    );
    expect(Object.keys(projectDetailView(withPrivate, anon)).sort()).toEqual(
      DETAIL_KEYS
    );
  });

  it("carries the student mark for every viewer, and nothing about the mentor", () => {
    const mentored = row({
      mentorEmail: "mentor@example.edu",
      studentProposed: true,
    });
    for (const viewer of [anon, other, owner, admin]) {
      const view = projectDetailView(mentored, viewer);
      expect(view.studentProposed).toBe(true);
      // Neither the address nor the name (#336), and since #402 no derived
      // flag either: staff read both through getProjectMentorship, and the
      // admin projection adds the name back.
      for (const key of Object.keys(view)) {
        expect(key.toLowerCase()).not.toContain("mentor");
      }
    }
  });

  it("omits the private link key and the machine columns, staff included", () => {
    const view = projectDetailView(withPrivate, admin);
    for (const key of [
      "proposerEmail",
      "mentorEmail",
      "proposerId",
      "publishedAt",
      "archivedAt",
      "searchVector",
      "embedding",
      "embeddingSourceHash",
      "embeddingUpdatedAt",
      // The social summary itself IS public (#498), because it is the
      // og:description. The three columns that govern it are not: they say
      // whether staff wrote it by hand and when, which is review bookkeeping.
      "socialSummarySourceHash",
      "socialSummaryUpdatedAt",
      "socialSummaryIsManual",
      "createdAt",
      "updatedAt",
    ]) {
      expect(view).not.toHaveProperty(key);
    }
  });

  it("carries the social summary to every viewer, anonymous included", () => {
    // It is the og:description on a page anyone can fetch, so there is no
    // audience that may see the project but not its preview text (#498).
    for (const viewer of [anon, other, owner, admin]) {
      expect(projectDetailView(withPrivate, viewer).socialSummary).toBe(
        "A one-line summary"
      );
    }
  });

  it("does not mutate the row it was handed", () => {
    const original = row({ notes: "secret" });
    projectDetailView(original, other);
    expect(original.notes).toBe("secret");
  });
});

describe("filterCommentsForViewer", () => {
  const comments = [
    { id: "c1", isInternal: false, content: "public" },
    { id: "c2", isInternal: true, content: "internal" },
  ];
  const project = p({ status: "published" });

  it("shows the submitter only non-internal comments", () => {
    const result = filterCommentsForViewer(comments, owner, project);
    expect(result).toEqual([comments[0]]);
  });

  it("keeps all for staff", () => {
    const result = filterCommentsForViewer(comments, admin, project);
    expect(result).toEqual(comments);
  });

  it("hides all comments from non-owner users", () => {
    const result = filterCommentsForViewer(comments, other, project);
    expect(result).toEqual([]);
  });

  it("hides all comments from anonymous viewers", () => {
    const result = filterCommentsForViewer(comments, anon, project);
    expect(result).toEqual([]);
  });
});
