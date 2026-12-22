import { fc, test } from "@fast-check/vitest";
import { describe, expect, it } from "vitest";
import { trickyText } from "#/test/shared/arbitraries";
import {
  batchStatusChangeNotifications,
  commentNotifications,
  projectDuplicatedNotification,
  projectsClaimedNotification,
  proposerReassignedNotification,
  softDeleteNotification,
  statusChangeNotification,
} from "../project-notifications";
import { PROJECT_STATUSES } from "../vocabularies";

const project = {
  id: "p-1",
  proposerId: "u-proposer" as string | null,
  title: "Fish ladder telemetry",
};

const comment = {
  authorId: "u-staff",
  content: "Looks good.",
  id: "c-1",
  isInternal: false as boolean | null,
  parentId: null as string | null,
};

describe("statusChangeNotification", () => {
  it("tells the proposer, and links to the project", () => {
    const row = statusChangeNotification(project, "approved", "u-staff");
    expect(row?.userId).toBe("u-proposer");
    expect(row?.type).toBe("status_change");
    expect(row?.title).toBe(
      "Your project 'Fish ladder telemetry' is now approved"
    );
    expect(row?.message).toBe("");
    expect(row?.link).toBe("/projects/p-1");
  });

  it("says nothing when the proposer is the one who acted", () => {
    // A proposer submitting their own project is the only person to tell, so
    // there is nobody to tell. The whole of the silence rule.
    expect(
      statusChangeNotification(project, "submitted", "u-proposer")
    ).toBeNull();
  });

  it("says nothing when the project has no proposer", () => {
    expect(
      statusChangeNotification(
        { ...project, proposerId: null },
        "approved",
        "u-staff"
      )
    ).toBeNull();
  });

  it("changes_requested gets its own title and quotes the comment", () => {
    const row = statusChangeNotification(
      project,
      "changes_requested",
      "u-staff",
      "  Tighten the objectives.  "
    );
    expect(row?.title).toBe("Changes requested on 'Fish ladder telemetry'");
    expect(row?.message).toBe("Tighten the objectives.");
  });

  it("writes no message when the comment is blank", () => {
    // Whitespace only is treated as absent, which is why the trim happens
    // before the message is chosen rather than inside the template.
    const row = statusChangeNotification(
      project,
      "changes_requested",
      "u-staff",
      "   "
    );
    expect(row?.title).toBe("Changes requested on 'Fish ladder telemetry'");
    expect(row?.message).toBe("");
  });

  it("does not quote a comment on any other status", () => {
    const row = statusChangeNotification(
      project,
      "approved",
      "u-staff",
      "Nice work"
    );
    expect(row?.message).toBe("");
  });

  // The bell shows the message under the title (#957), so one that only says
  // the title again is a line spent on nothing.
  it("writes no message for a status the title already names", () => {
    for (const status of PROJECT_STATUSES) {
      if (status !== "archived") {
        expect(
          statusChangeNotification(project, status, "u-staff")?.message
        ).toBe("");
      }
    }
  });
});

// In the message since the bell shows it (#957); the title names the status.
describe("the offer to run an archived project again (#489)", () => {
  it("is the message of a single archive", () => {
    const row = statusChangeNotification(project, "archived", "u-staff");
    expect(row?.title).toBe(
      "Your project 'Fish ladder telemetry' is now archived"
    );
    expect(row?.message).toBe("To run it again, duplicate it as a draft.");
    expect(row?.link).toBe("/projects/p-1");
  });

  it("rides no other status, and never the title", () => {
    for (const status of PROJECT_STATUSES) {
      const row = statusChangeNotification(project, status, "u-staff");
      expect(row?.message.includes("duplicate it")).toBe(status === "archived");
      expect(row?.title.includes("duplicate it")).toBe(false);
    }
  });

  it("follows the comment, on a line of its own, on a batch row for one project", () => {
    const [row] = batchStatusChangeNotifications(
      [project],
      "archived",
      "u-staff",
      "End of term"
    );
    expect(row.title).toBe(
      "Your project 'Fish ladder telemetry' is now archived"
    );
    expect(row.message).toBe(
      "End of term\nTo run it again, duplicate it as a draft."
    );
  });

  it("speaks of one of several on a batch row that counts them", () => {
    const [row] = batchStatusChangeNotifications(
      [project, { ...project, id: "p-2" }],
      "archived",
      "u-staff"
    );
    expect(row.title).toBe("2 of your projects were archived");
    expect(row.message).toBe("To run one again, duplicate it as a draft.");
  });

  it("goes to neither the actor nor a project with no proposer", () => {
    expect(
      statusChangeNotification(project, "archived", "u-proposer")
    ).toBeNull();
    expect(
      statusChangeNotification(
        { ...project, proposerId: null },
        "archived",
        "u-staff"
      )
    ).toBeNull();
  });
});

describe("projectDuplicatedNotification", () => {
  const copy = { ...project, id: "p-copy" };

  it("tells the proposer, and links to the new draft", () => {
    expect(projectDuplicatedNotification(copy, "u-staff")).toEqual({
      link: "/projects/p-copy",
      message: "Update it and submit it for review to run the project again.",
      title:
        "Staff duplicated your project 'Fish ladder telemetry' as a new draft",
      type: "project_duplicated",
      userId: "u-proposer",
    });
  });

  it("tells neither the actor nor a project with no proposer", () => {
    expect(projectDuplicatedNotification(copy, "u-proposer")).toBeNull();
    expect(
      projectDuplicatedNotification({ ...copy, proposerId: null }, "u-staff")
    ).toBeNull();
  });
});

describe("softDeleteNotification", () => {
  it.each(["soft-deleted", "restored", "hard-deleted"] as const)(
    "names the action in the title and writes no message: %s",
    (action) => {
      const row = softDeleteNotification(project, action, "u-staff");
      expect(row?.userId).toBe("u-proposer");
      expect(row?.type).toBe("soft_delete");
      expect(row?.title).toBe(
        `Your project 'Fish ladder telemetry' was ${action} by staff`
      );
      expect(row?.message).toBe("");
      expect(row?.link).toBe("/projects/p-1");
    }
  );

  it("says nothing when the proposer is the one who acted", () => {
    expect(
      softDeleteNotification(project, "soft-deleted", "u-proposer")
    ).toBeNull();
  });

  it("says nothing when the project has no proposer", () => {
    expect(
      softDeleteNotification(
        { ...project, proposerId: null },
        "soft-deleted",
        "u-staff"
      )
    ).toBeNull();
  });
});

describe("commentNotifications", () => {
  it("tells the proposer, and links to the comment anchor", () => {
    const rows = commentNotifications(project, comment, null);
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe("u-proposer");
    expect(rows[0].type).toBe("comment");
    expect(rows[0].title).toBe("New comment on 'Fish ladder telemetry'");
    expect(rows[0].message).toBe("Looks good.");
    expect(rows[0].link).toBe("/projects/p-1#comment-c-1");
  });

  it("tells nobody about an internal comment", () => {
    // Staff talking among themselves. Checked before recipients are gathered,
    // so a reply to an internal comment does not reach the parent's author
    // either.
    expect(
      commentNotifications(
        project,
        { ...comment, isInternal: true },
        "u-other-staff"
      )
    ).toEqual([]);
  });

  it("does not tell the proposer about their own comment", () => {
    expect(
      commentNotifications(
        project,
        { ...comment, authorId: "u-proposer" },
        null
      )
    ).toEqual([]);
  });

  it("tells the parent's author as well as the proposer", () => {
    const rows = commentNotifications(project, comment, "u-other");
    expect(rows.map((r) => r.userId)).toEqual(["u-proposer", "u-other"]);
  });

  it("does not tell the parent's author about their own reply", () => {
    const rows = commentNotifications(project, comment, "u-staff");
    expect(rows.map((r) => r.userId)).toEqual(["u-proposer"]);
  });

  it("tells the proposer once when they are also the parent's author", () => {
    // The proposer replying under their own comment, answered by someone else.
    // Without the Set this would insert two identical rows.
    const rows = commentNotifications(project, comment, "u-proposer");
    expect(rows.map((r) => r.userId)).toEqual(["u-proposer"]);
  });

  it("truncates the message at 200 characters", () => {
    const rows = commentNotifications(
      project,
      { ...comment, content: "x".repeat(500) },
      null
    );
    expect(rows[0].message).toHaveLength(200);
  });
});

describe("proposerReassignedNotification", () => {
  it("tells the new proposer and links to the project", () => {
    const row = proposerReassignedNotification(project, "u-staff");
    expect(row?.userId).toBe("u-proposer");
    expect(row?.type).toBe("proposer_reassigned");
    expect(row?.title).toBe(
      "You are now the proposer of 'Fish ladder telemetry'"
    );
    expect(row?.message).toBe("");
    expect(row?.link).toBe("/projects/p-1");
  });

  it("says nothing on an unlink, or when staff assign it to themselves", () => {
    expect(
      proposerReassignedNotification(
        { ...project, proposerId: null },
        "u-staff"
      )
    ).toBeNull();
    expect(proposerReassignedNotification(project, "u-proposer")).toBeNull();
  });
});

describe("projectsClaimedNotification", () => {
  it("counts the projects and links to the user's list", () => {
    const row = projectsClaimedNotification("u-new", 2);
    expect(row.userId).toBe("u-new");
    expect(row.type).toBe("projects_claimed");
    expect(row.title).toBe("2 projects were linked to your account");
    expect(row.link).toBe("/my/projects");
  });

  it("uses the singular for one", () => {
    expect(projectsClaimedNotification("u-new", 1).title).toBe(
      "1 project was linked to your account"
    );
  });
});

describe("batchStatusChangeNotifications", () => {
  const own = (id: string, proposerId: string | null, title = id) => ({
    id,
    proposerId,
    title,
  });

  it("gives a proposer with several projects one row that counts them and links to their list", () => {
    const rows = batchStatusChangeNotifications(
      [own("p-1", "u-a"), own("p-2", "u-a"), own("p-3", "u-a")],
      "archived",
      "u-staff"
    );
    expect(rows).toEqual([
      {
        userId: "u-a",
        type: "status_change",
        title: "3 of your projects were archived",
        message: "To run one again, duplicate it as a draft.",
        link: "/my/projects",
      },
    ]);
  });

  it("gives a proposer with one project the row a single transition writes", () => {
    const one = own("p-1", "u-b", "Fish ladder telemetry");
    expect(
      batchStatusChangeNotifications([one], "published", "u-staff")
    ).toEqual([statusChangeNotification(one, "published", "u-staff")]);
  });

  it("tells nobody for a project with no proposer or whose proposer is the actor", () => {
    expect(
      batchStatusChangeNotifications(
        [own("p-1", null), own("p-2", "u-staff"), own("p-3", "u-staff")],
        "archived",
        "u-staff"
      )
    ).toEqual([]);
  });

  it("carries the trimmed comment on the counted row and the single row alike", () => {
    const rows = batchStatusChangeNotifications(
      [own("p-1", "u-a"), own("p-2", "u-a"), own("p-3", "u-b")],
      "published",
      "u-staff",
      "  Welcome to the fall catalog.  "
    );
    expect(rows.map((r) => [r.userId, r.message])).toEqual([
      ["u-a", "Welcome to the fall catalog."],
      ["u-b", "Welcome to the fall catalog."],
    ]);
    expect(rows[1].title).toBe("Your project 'p-3' is now published");
    expect(rows[1].link).toBe("/projects/p-3");
  });

  it("ignores a blank comment", () => {
    const [row] = batchStatusChangeNotifications(
      [own("p-1", "u-a"), own("p-2", "u-a")],
      "archived",
      "u-staff",
      "   "
    );
    expect(row.message).toBe("To run one again, duplicate it as a draft.");
  });
});

const ACTOR = "u-actor";
// Three proposers besides the actor, so a batch usually holds both one with a
// single project and one with several.
const generatedBatch = fc.uniqueArray(
  fc.record({
    id: fc.uuid(),
    proposerId: fc.constantFrom(null, ACTOR, "u-a", "u-b", "u-c"),
    title: trickyText({ maxLength: 12 }),
  }),
  { maxLength: 7, selector: (row) => row.id }
);

describe("batchStatusChangeNotifications, on generated batches", () => {
  test.prop([generatedBatch, fc.constantFrom("archived", "published")])(
    "tells each proposer once, by title for one project and by count for more",
    (batch, status) => {
      const told = batch.filter((row) => row.proposerId !== ACTOR);
      const expected = new Map(
        told.flatMap(({ proposerId }) => {
          if (!proposerId) {
            return [];
          }
          const theirs = told.filter((row) => row.proposerId === proposerId);
          const title =
            theirs.length === 1
              ? statusChangeNotification(theirs[0], status, ACTOR)?.title
              : `${theirs.length} of your projects were ${status}`;
          return [[proposerId, title] as const];
        })
      );
      const rows = batchStatusChangeNotifications(batch, status, ACTOR);
      expect(rows).toHaveLength(expected.size);
      expect(new Map(rows.map((row) => [row.userId, row.title]))).toEqual(
        expected
      );
    }
  );
});

describe("batchStatusChangeNotifications, messages on generated batches", () => {
  test.prop([
    generatedBatch,
    fc.constantFrom("archived", "published"),
    fc.option(trickyText({ maxLength: 40 }), { nil: undefined }),
  ])(
    "carries a written comment first and an archive's offer last, in the message only",
    (batch, status, note) => {
      const written = note?.trim();
      for (const row of batchStatusChangeNotifications(
        batch,
        status,
        ACTOR,
        note
      )) {
        const parts = row.message === "" ? [] : row.message.split("\n");
        if (written) {
          expect(row.message.startsWith(written)).toBe(true);
        }
        expect(
          parts.at(-1)?.endsWith("duplicate it as a draft.") ?? false
        ).toBe(status === "archived");
        expect(row.title.includes("duplicate it")).toBe(false);
      }
    }
  );
});

describe("statusChangeNotification, on generated input", () => {
  const someone = fc.constantFrom("u-a", "u-b", "u-staff");
  test.prop([
    fc.record({
      id: fc.uuid(),
      proposerId: fc.option(someone, { nil: null }),
      title: trickyText({ maxLength: 8 }),
    }),
    fc.constantFrom(...PROJECT_STATUSES),
    someone,
    fc.oneof(
      fc.constantFrom(undefined, "", "   ", "a\n\nb"),
      trickyText({ maxLength: 12 })
    ),
  ])(
    "writes the trimmed comment on changes requested, the offer on archive, and otherwise nothing",
    (row, status, actor, note) => {
      const notice = statusChangeNotification(row, status, actor, note);
      expect(notice === null).toBe(!row.proposerId || row.proposerId === actor);
      if (!notice) {
        return;
      }
      let expected = "";
      if (status === "archived") {
        expected = "To run it again, duplicate it as a draft.";
      }
      if (status === "changes_requested" && note?.trim()) {
        expected = note.trim();
      }
      expect(notice.message).toBe(expected);
    }
  );
});
