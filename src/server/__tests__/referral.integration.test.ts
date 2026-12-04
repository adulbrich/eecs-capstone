import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "#/db";
import {
  projectEditLog,
  projectStatusHistory,
  projects,
  user,
} from "#/db/schema";
import { auth } from "#/lib/auth";
import { deleteAccountAs } from "#/server/_internal/account";
import { getAnalyticsAs } from "#/server/_internal/analytics";
import {
  createProjectAs,
  forceTransitionAs,
  performTransitionAs,
  softDeleteProjectAs,
  updateProjectProposerAs,
} from "#/server/_internal/projects";
import {
  getProjectAs,
  getProposerForEditAs,
} from "#/server/_internal/projects-queries";

/**
 * A new proposer is asked once, on their first submit, how they heard about
 * EECS Capstone (#783). "New" is derived on every read: none of the person's
 * projects has ever been approved.
 */

let seq = 0;
async function makeUser(label: string, role: "user" | "admin" = "user") {
  seq += 1;
  const email = `ref-${label}-${seq}-${Date.now()}@x.test`;
  await auth.api.createUser({ body: { email, name: label } });
  await db
    .update(user)
    .set({ emailVerified: true, role })
    .where(eq(user.email, email));
  const [u] = await db.select().from(user).where(eq(user.email, email));
  return { id: u.id, role: u.role, email: u.email };
}

function draft(title = "P") {
  return {
    title,
    description: null,
    problemStatement: null,
    objectives: null,
    minQualifications: null,
    prefQualifications: null,
    url: "",
    contactEmail: "",
    contactName: null,
    imageUrl: "",
    licenseRestrictions: null,
    notes: null,
    teamsSupported: 1,
  };
}

async function row(id: string) {
  const [r] = await db.select().from(projects).where(eq(projects.id, id));
  return r;
}

/** A project imported with a status and no history, as the legacy rows were. */
async function imported(
  status: "approved" | "published" | "draft",
  proposer: { proposerEmail?: string; proposerId?: string }
) {
  const [r] = await db
    .insert(projects)
    .values({
      title: "Imported",
      status,
      proposerEmail: proposer.proposerEmail ?? null,
      proposerId: proposer.proposerId ?? null,
    })
    .returning({ id: projects.id });
  return r.id;
}

/** A label, and the setup that leaves a project its owner may submit. */
type Case = [
  string,
  () => Promise<{ as: { id: string; role: string }; id: string }>,
];

const EVENT = { source: "event" as const, detail: "Career fair" };

describe("the first submit (#783)", () => {
  it("stores the answer and its detail with the transition", async () => {
    const owner = await makeUser("first");
    const { id } = await createProjectAs(owner, draft());

    const before = await getProjectAs(owner, { id });
    expect(before.proposerPrompt).toEqual({
      asksReferral: true,
      meetingAddress: null,
    });

    await performTransitionAs(owner, id, "submitted", undefined, {
      referral: EVENT,
    });
    const r = await row(id);
    expect(r.status).toBe("submitted");
    expect(r.referralSource).toBe("event");
    expect(r.referralDetail).toBe("Career fair");

    // Asked once: the same project, and the next one, ask nothing.
    const after = await getProjectAs(owner, { id });
    expect(after.proposerPrompt).toEqual({
      asksReferral: false,
      meetingAddress: owner.email,
    });
  });

  it("submits with no answer and stores nulls", async () => {
    const owner = await makeUser("none");
    const { id } = await createProjectAs(owner, draft());
    await performTransitionAs(owner, id, "submitted", undefined, {
      referral: { source: null, detail: "ignored without an answer" },
    });
    const r = await row(id);
    expect(r.status).toBe("submitted");
    expect(r.referralSource).toBeNull();
    expect(r.referralDetail).toBeNull();
  });

  it("stores neither when the submit fails", async () => {
    const owner = await makeUser("fail");
    const { id } = await createProjectAs(owner, draft());
    await db
      .update(projects)
      .set({ status: "approved" })
      .where(eq(projects.id, id));
    await expect(
      performTransitionAs(owner, id, "submitted", undefined, {
        referral: EVENT,
      })
    ).rejects.toThrow();
    const r = await row(id);
    expect(r.referralSource).toBeNull();
    expect(r.referralDetail).toBeNull();
  });

  it("ignores an answer from anyone who should not be asked, and still submits", async () => {
    const cases: Case[] = [
      [
        "a second project",
        async () => {
          const owner = await makeUser("second");
          const first = await createProjectAs(owner, draft());
          await performTransitionAs(owner, first.id, "submitted");
          const { id } = await createProjectAs(owner, draft());
          return { id, as: owner };
        },
      ],
      [
        "a resubmit after changes requested",
        async () => {
          const owner = await makeUser("resub");
          const admin = await makeUser("resub-admin", "admin");
          const { id } = await createProjectAs(owner, draft());
          await performTransitionAs(owner, id, "submitted");
          await performTransitionAs(admin, id, "changes_requested", "fix");
          return { id, as: owner };
        },
      ],
      [
        "a withdraw and resubmit",
        async () => {
          const owner = await makeUser("withdraw");
          const { id } = await createProjectAs(owner, draft());
          await performTransitionAs(owner, id, "submitted");
          await performTransitionAs(owner, id, "draft");
          return { id, as: owner };
        },
      ],
      [
        "an imported approved project",
        async () => {
          const owner = await makeUser("imported");
          await imported("approved", { proposerId: owner.id });
          const { id } = await createProjectAs(owner, draft());
          return { id, as: owner };
        },
      ],
      ...(["approved", "published", "archived"] as const).map(
        (status): Case => [
          `a project now ${status}`,
          async () => {
            const owner = await makeUser(`was-${status}`);
            const admin = await makeUser(`was-${status}-admin`, "admin");
            const earlier = await createProjectAs(owner, draft());
            await forceTransitionAs(admin, earlier.id, status);
            const { id } = await createProjectAs(owner, draft());
            return { id, as: owner };
          },
        ]
      ),
      [
        "staff submitting their own first project",
        async () => {
          const admin = await makeUser("staff-own", "admin");
          const { id } = await createProjectAs(admin, draft());
          return { id, as: admin };
        },
      ],
    ];
    for (const [label, setup] of cases) {
      const { id, as } = await setup();
      const page = await getProjectAs(as, { id });
      expect(page.proposerPrompt?.asksReferral ?? false, label).toBe(false);
      await performTransitionAs(as, id, "submitted", undefined, {
        referral: EVENT,
      });
      const r = await row(id);
      expect(r.status, label).toBe("submitted");
      expect(r.referralSource, label).toBeNull();
    }
  });

  it("keeps a pair staff filled in on the draft when the proposer skips the question", async () => {
    const owner = await makeUser("prefilled");
    const admin = await makeUser("prefilled-admin", "admin");
    const { id } = await createProjectAs(owner, draft());
    await updateProjectProposerAs(admin, {
      id,
      proposerEmail: owner.email,
      referral: { source: "capstone_staff", detail: null },
      studentProposed: false,
    });
    await performTransitionAs(owner, id, "submitted", undefined, {
      referral: { source: null, detail: null },
    });
    expect((await row(id)).referralSource).toBe("capstone_staff");
  });

  it("tells the staff inbox the proposer is new and how they heard", async () => {
    const env = { ...process.env };
    process.env.BETTER_AUTH_URL = "https://app";
    process.env.EMAIL_STAFF_INBOX = "review@oregonstate.edu";
    try {
      const owner = await makeUser("mail");
      const admin = await makeUser("mail-admin", "admin");
      const send = vi.fn().mockResolvedValue(undefined);
      const { id } = await createProjectAs(owner, draft());
      await performTransitionAs(owner, id, "submitted", undefined, {
        referral: { source: "event", detail: "Career\nfair" },
        send,
      });
      const first = send.mock.calls[0]?.[1];
      expect(first.text).toContain(
        "New proposer: none of their projects has been approved yet."
      );
      expect(first.text).toContain(
        "Heard about us from: An event (Career fair)"
      );

      // Approved, sent back, resubmitted: not new, and the answer stays.
      await performTransitionAs(admin, id, "approved", undefined, { send });
      await forceTransitionAs(admin, id, "changes_requested", "again", {
        send,
      });
      send.mockClear();
      await performTransitionAs(owner, id, "submitted", undefined, { send });
      const second = send.mock.calls[0]?.[1];
      expect(second.text).not.toContain("New proposer");
      expect(second.text).toContain("Heard about us from: An event");
    } finally {
      process.env = env;
    }
  });
});

describe("who is a new proposer (#783)", () => {
  it("badges every project of a new proposer, and none once any is approved, even sent back or soft deleted", async () => {
    const owner = await makeUser("badge");
    const admin = await makeUser("badge-admin", "admin");
    const a = await createProjectAs(owner, draft("A"));
    const b = await createProjectAs(owner, draft("B"));
    await performTransitionAs(owner, a.id, "submitted");
    await performTransitionAs(owner, b.id, "submitted");
    expect((await getProjectAs(admin, a)).proposerIsNew).toBe(true);
    expect((await getProjectAs(admin, b)).proposerIsNew).toBe(true);

    await performTransitionAs(admin, a.id, "approved");
    await forceTransitionAs(admin, a.id, "changes_requested", "back");
    expect((await getProjectAs(admin, b)).proposerIsNew).toBe(false);
    await softDeleteProjectAs(admin, a.id);
    expect((await getProjectAs(admin, b)).proposerIsNew).toBe(false);
  });

  it("exempts nobody: a staff member's own project is badged", async () => {
    const admin = await makeUser("staff-badge", "admin");
    const { id } = await createProjectAs(admin, draft());
    expect((await getProjectAs(admin, { id })).proposerIsNew).toBe(true);
  });

  it("matches an unlinked proposer by the stored address, an account ignoring case, and badges nobody on file", async () => {
    const admin = await makeUser("match-admin", "admin");
    const unlinked = await imported("draft", {
      proposerEmail: "dana@acme.example",
    });
    expect((await getProjectAs(admin, { id: unlinked })).proposerIsNew).toBe(
      true
    );
    await imported("approved", { proposerEmail: "dana@acme.example" });
    expect((await getProjectAs(admin, { id: unlinked })).proposerIsNew).toBe(
      false
    );

    const owner = await makeUser("case");
    await db
      .update(user)
      .set({ email: owner.email.toUpperCase() })
      .where(eq(user.id, owner.id));
    const { id } = await createProjectAs(owner, draft());
    expect((await getProjectAs(admin, { id })).proposerIsNew).toBe(true);
    // An unlinked approved project at the account's address, in lowercase.
    await imported("approved", { proposerEmail: owner.email });
    expect((await getProjectAs(admin, { id })).proposerIsNew).toBe(false);

    const nobody = await imported("draft", {});
    expect((await getProjectAs(admin, { id: nobody })).proposerIsNew).toBe(
      null
    );
  });

  it("drops the badge when staff reassign the project to a proposer who is not new", async () => {
    const owner = await makeUser("reassign");
    const admin = await makeUser("reassign-admin", "admin");
    const { id } = await createProjectAs(owner, draft());
    await imported("approved", { proposerEmail: "known@acme.example" });
    expect((await getProjectAs(admin, { id })).proposerIsNew).toBe(true);
    await updateProjectProposerAs(admin, {
      id,
      proposerEmail: "known@acme.example",
      studentProposed: false,
    });
    expect((await getProjectAs(admin, { id })).proposerIsNew).toBe(false);
  });
});

describe("what reaches whom (#783)", () => {
  it("keeps both columns out of every page payload and the derived fields to their viewers", async () => {
    const owner = await makeUser("payload");
    const admin = await makeUser("payload-admin", "admin");
    const other = await makeUser("payload-other");
    const { id } = await createProjectAs(owner, draft());
    await performTransitionAs(owner, id, "submitted", undefined, {
      referral: EVENT,
    });
    await performTransitionAs(admin, id, "approved");
    await performTransitionAs(admin, id, "published");

    for (const viewer of [null, other, owner, admin]) {
      const page = await getProjectAs(viewer, { id });
      const json = JSON.stringify(page.project);
      expect(json).not.toContain("referral");
      expect(json).not.toContain("Career fair");
      if (viewer !== admin) {
        expect(page.proposerIsNew).toBeNull();
      }
      if (viewer !== owner) {
        expect(page.proposerPrompt).toBeNull();
      }
    }
    // The proposer, no longer new, sees no meeting note.
    expect((await getProjectAs(owner, { id })).proposerPrompt).toEqual({
      asksReferral: false,
      meetingAddress: null,
    });
  });
});

describe("the staff Proposer section (#783)", () => {
  async function logOf(id: string) {
    return await db
      .select()
      .from(projectEditLog)
      .where(eq(projectEditLog.projectId, id));
  }

  it("saves both fields with an edit-log row, and moves nothing in Recently updated", async () => {
    const owner = await makeUser("staff-save");
    const admin = await makeUser("staff-save-admin", "admin");
    const { id } = await createProjectAs(owner, draft());
    const before = (await row(id)).updatedAt;

    await updateProjectProposerAs(admin, {
      id,
      proposerEmail: owner.email,
      referral: { source: "colleague", detail: "Dana" },
      studentProposed: false,
    });
    const r = await row(id);
    expect(r.referralSource).toBe("colleague");
    expect(r.referralDetail).toBe("Dana");
    expect(r.updatedAt).toEqual(before);
    const [log] = await logOf(id);
    expect(log.changedFields).toEqual(
      expect.arrayContaining(["referralSource", "referralDetail"])
    );

    const edit = await getProposerForEditAs(admin, { projectId: id });
    expect(edit.referralSource).toBe("colleague");
    expect(edit.referralDetail).toBe("Dana");
  });

  it("changes neither field on a save without the keys, keeps the pair on a reassign, and clears both with no answer", async () => {
    const owner = await makeUser("staff-keep");
    const admin = await makeUser("staff-keep-admin", "admin");
    const { id } = await createProjectAs(owner, draft());
    await updateProjectProposerAs(admin, {
      id,
      proposerEmail: owner.email,
      referral: { source: "colleague", detail: "Dana" },
      studentProposed: false,
    });

    await updateProjectProposerAs(admin, {
      id,
      proposerEmail: "someone@else.example",
      studentProposed: true,
    });
    let r = await row(id);
    expect(r.referralSource).toBe("colleague");
    expect(r.referralDetail).toBe("Dana");

    await updateProjectProposerAs(admin, {
      id,
      proposerEmail: "someone@else.example",
      referral: { source: null, detail: "stray" },
      studentProposed: true,
    });
    r = await row(id);
    expect(r.referralSource).toBeNull();
    expect(r.referralDetail).toBeNull();
  });
});

describe("closing an account (#783)", () => {
  it("clears the detail, its earlier values in the edit log, and keeps the answer", async () => {
    const owner = await makeUser("close");
    const admin = await makeUser("close-admin", "admin");
    const { id } = await createProjectAs(owner, draft());
    await performTransitionAs(owner, id, "submitted", undefined, {
      referral: EVENT,
    });
    // A staff correction logs the proposer's words as the old value.
    await updateProjectProposerAs(admin, {
      id,
      proposerEmail: owner.email,
      referral: { source: "event", detail: "Expo" },
      studentProposed: false,
    });
    await deleteAccountAs(owner, { confirmEmail: owner.email });
    const r = await row(id);
    expect(r.referralSource).toBe("event");
    expect(r.referralDetail).toBeNull();
    const logs = await db
      .select()
      .from(projectEditLog)
      .where(eq(projectEditLog.projectId, id));
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain("Career fair");
    expect(JSON.stringify(logs)).not.toContain("Expo");
  });
});

describe("analytics: how new proposers heard about us (#783)", () => {
  function day(offset: number): string {
    return new Date(Date.now() + offset * 86_400_000)
      .toISOString()
      .slice(0, 10);
  }
  const RANGE = { from: day(-30), to: day(0), programId: null };

  function counts(rows: { count: number; key: string }[]) {
    return Object.fromEntries(
      rows.filter((r) => r.count).map((r) => [r.key, r.count])
    );
  }

  it("counts each new person once by their first answer, says not answered, and ignores imports and returning proposers", async () => {
    const admin = await makeUser("an-admin", "admin");

    // Three submitted projects, one answer: counted once, as an event.
    const busy = await makeUser("an-busy");
    for (const answer of [EVENT, null, null]) {
      const { id } = await createProjectAs(busy, draft());
      await performTransitionAs(busy, id, "submitted", undefined, {
        ...(answer ? { referral: answer } : {}),
      });
    }

    // A new proposer who skipped the question.
    const quiet = await makeUser("an-quiet");
    const q = await createProjectAs(quiet, draft());
    await performTransitionAs(quiet, q.id, "submitted");

    // Returning: an imported approved project, then a first submit here.
    const returning = await makeUser("an-returning");
    await imported("approved", { proposerId: returning.id });
    const ret = await createProjectAs(returning, draft());
    await performTransitionAs(returning, ret.id, "submitted");

    // An import that was never submitted here.
    await imported("published", { proposerEmail: "legacy@acme.example" });

    const view = await getAnalyticsAs(admin, RANGE);
    expect(counts(view.flows.newProposersByReferral)).toEqual({
      event: 1,
      not_answered: 1,
    });
    expect(view.flows.newProposersByReferral.map((r) => r.key)).toContain(
      "colleague"
    );

    // Outside the range, nobody.
    const past = await getAnalyticsAs(admin, {
      from: day(-90),
      to: day(-60),
      programId: null,
    });
    expect(counts(past.flows.newProposersByReferral)).toEqual({});
  });

  it("counts a person approved after their first submit, who was new at that moment", async () => {
    const admin = await makeUser("an2-admin", "admin");
    const owner = await makeUser("an2");
    const { id } = await createProjectAs(owner, draft());
    await performTransitionAs(owner, id, "submitted", undefined, {
      referral: { source: "web", detail: null },
    });
    await performTransitionAs(admin, id, "approved");
    const view = await getAnalyticsAs(admin, RANGE);
    expect(counts(view.flows.newProposersByReferral)).toEqual({ web: 1 });
  });

  it("keeps an import's proposer out once staff archive the import after their first submit", async () => {
    // The archive is the import's first history row, written after the
    // submit; the import was accepted long before it.
    const admin = await makeUser("an3-admin", "admin");
    const owner = await makeUser("an3");
    const legacy = await imported("published", { proposerId: owner.id });
    const { id } = await createProjectAs(owner, draft());
    await performTransitionAs(owner, id, "submitted");
    await performTransitionAs(admin, legacy, "archived");
    const view = await getAnalyticsAs(admin, RANGE);
    expect(counts(view.flows.newProposersByReferral)).toEqual({});
  });
});

describe("history rows the badge reads (#783)", () => {
  it("treats a history row into approved as approved, even after the status moved on", async () => {
    const owner = await makeUser("hist");
    const admin = await makeUser("hist-admin", "admin");
    const a = await createProjectAs(owner, draft());
    const b = await createProjectAs(owner, draft());
    await db.insert(projectStatusHistory).values({
      projectId: a.id,
      oldStatus: "submitted",
      newStatus: "approved",
      changedBy: admin.id,
    });
    expect((await getProjectAs(admin, b)).proposerIsNew).toBe(false);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
