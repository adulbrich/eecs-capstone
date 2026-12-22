import { fc, test } from "@fast-check/vitest";
import { describe, expect, it } from "vitest";
import type { ItemStatus } from "#/lib/vocabularies";
import { INVENTORY_ITEM_STATUSES } from "#/lib/vocabularies";
import { trickyText } from "#/test/shared/arbitraries";
import {
  customLineNotification,
  notificationFor,
  overdueNotifications,
  toNotificationRow,
} from "../inventory-notifications";

const item = {
  currentHolderEmail: null as string | null,
  currentHolderId: null as string | null,
  currentRequestItemId: null as string | null,
  id: "i-1",
  name: "Oculus Quest 3",
  status: "reserved" as ItemStatus,
};

describe("notificationFor", () => {
  it("sends a denial to the requester, not to whoever holds the item", () => {
    // The subtlest rule in the domain: staff can take a still-pending item
    // straight to checked_out for a teammate, so the holder and the person
    // owed the denial are two different people.
    const row = notificationFor(
      { ...item, currentHolderId: "u-teammate" },
      { nextStatus: "available", comment: "Out of scope this term" },
      { accountId: "u-teammate", email: null },
      { outcome: "rejected", requesterId: "u-requester", requesterEmail: null }
    );
    expect(row?.recipient.accountId).toBe("u-requester");
    expect(row?.type).toBe("inventory_request_rejected");
    expect(row?.message).toBe("Out of scope this term");
  });

  it("answers the denial before asking who holds the item", () => {
    // A label hold resolves to nobody, and the recipient guard below would
    // have swallowed the denial owed to the person who asked.
    const row = notificationFor(
      { ...item, currentHolderId: null },
      { nextStatus: "available" },
      null,
      { outcome: "rejected", requesterId: "u-requester", requesterEmail: null }
    );
    expect(row?.recipient.accountId).toBe("u-requester");
  });

  it("says nothing for a rejection with no resolved requester", () => {
    expect(
      notificationFor(item, { nextStatus: "available" }, null, {
        outcome: "rejected",
        requesterId: null,
        requesterEmail: null,
      })
    ).toBeNull();
  });

  it("says nothing when a requester cancels their own line", () => {
    expect(
      notificationFor(
        item,
        { nextStatus: "available", authority: "self_cancel" },
        { accountId: "u-holder", email: null },
        null
      )
    ).toBeNull();
  });

  it("says nothing when there is nobody to tell", () => {
    expect(
      notificationFor(item, { nextStatus: "reserved" }, null, null)
    ).toBeNull();
  });

  it("names the pickup date on a reservation, and omits it when absent", () => {
    const withDate = notificationFor(
      item,
      { nextStatus: "reserved", pickupBy: new Date("2026-09-01") },
      { accountId: "u-holder", email: null },
      null
    );
    expect(withDate?.type).toBe("inventory_request_approved");
    expect(withDate?.title).toContain("Pick up by");

    const without = notificationFor(
      item,
      { nextStatus: "reserved" },
      { accountId: "u-holder", email: null },
      null
    );
    expect(without?.title).not.toContain("Pick up by");
  });

  it("names the Pacific day in the title, not the server's", () => {
    // 2 am UTC on the 29th is 7 pm on the 28th in Corvallis.
    const notice = notificationFor(
      item,
      { nextStatus: "reserved", pickupBy: new Date("2026-10-29T02:00:00Z") },
      { accountId: "u-holder", email: null },
      null
    );
    expect(notice?.title).toBe(
      "Reserved: Oculus Quest 3. Pick up by Oct 28, 2026."
    );
  });

  it("gives the window, place, note and inbox one paragraph each, and the bell all but the first", () => {
    const notice = notificationFor(
      item,
      {
        nextStatus: "reserved",
        pickupFrom: new Date("2026-10-28T21:00:00Z"),
        pickupBy: new Date("2026-10-28T23:00:00Z"),
        pickupPlace: "  KEC 1148, the instructor office  ",
        pickupNote: "Bring your student ID.",
      },
      { accountId: "u-holder", email: null },
      null,
      "capstone@oregonstate.edu"
    );
    const terms = [
      "Pick up on Oct 28, 2026, 2:00 PM to 4:00 PM.",
      "Where to pick up: KEC 1148, the instructor office",
      "Bring your student ID.",
      "If this time doesn't work, email capstone@oregonstate.edu.",
    ];
    expect(notice?.emailMessage).toBe(
      ["Your request for Oculus Quest 3 was approved.", ...terms].join("\n\n")
    );
    // The title already says it was reserved (#957).
    expect(notice?.message).toBe(terms.join("\n"));
  });

  it("says pick up by for a deadline alone, and asks for no reply without one", () => {
    const byDay = notificationFor(
      item,
      { nextStatus: "reserved", pickupBy: new Date("2026-10-29T06:59:59Z") },
      { accountId: "u-holder", email: null },
      null,
      "capstone@oregonstate.edu"
    );
    expect(byDay?.emailMessage).toContain("Pick up by Oct 28, 2026.");
    expect(byDay?.emailMessage).toContain("If this time doesn't work");
    // The title says the day, so the bell does not say it again (#957).
    expect(byDay?.title).toBe(
      "Reserved: Oculus Quest 3. Pick up by Oct 28, 2026."
    );
    expect(byDay?.message).toBe(
      "If this time doesn't work, email capstone@oregonstate.edu."
    );

    const noDeadline = notificationFor(
      item,
      { nextStatus: "reserved", pickupPlace: "KEC 1148" },
      { accountId: "u-holder", email: null },
      null,
      "capstone@oregonstate.edu"
    );
    expect(noDeadline?.emailMessage).toBe(
      "Your request for Oculus Quest 3 was approved.\n\nWhere to pick up: KEC 1148"
    );
    expect(noDeadline?.message).toBe("Where to pick up: KEC 1148");

    const bare = notificationFor(
      item,
      { nextStatus: "reserved" },
      { accountId: "u-holder", email: null },
      null,
      "capstone@oregonstate.edu"
    );
    expect(bare?.emailMessage).toBe(
      "Your request for Oculus Quest 3 was approved."
    );
    expect(bare?.message).toBe("");
  });

  it("leaves the inbox line out when no inbox is configured", () => {
    const notice = notificationFor(
      item,
      { nextStatus: "reserved", pickupBy: new Date("2026-10-29T06:59:59Z") },
      { accountId: "u-holder", email: null },
      null,
      null
    );
    expect(notice?.emailMessage).not.toContain("If this time");
  });

  it("announces a checkout with its due date, year included", () => {
    // The year is load-bearing: an item due "Sep 1" with no year reads as this
    // year, and the whole point of the notice is that a deadline has meaning.
    const row = notificationFor(
      item,
      { nextStatus: "checked_out", dueAt: new Date("2026-09-01T12:00:00Z") },
      { accountId: "u-holder", email: null },
      null
    );
    expect(row?.type).toBe("inventory_item_checked_out");
    expect(row?.link).toBe("/my/items?filter=open");
    expect(row?.title).toContain("2026");
  });

  it("says the deadline is soon when there is none", () => {
    const row = notificationFor(
      item,
      { nextStatus: "checked_out" },
      { accountId: "u-holder", email: null },
      null
    );
    expect(row?.title).toContain("soon");
  });

  it("thanks a returner but closes a request otherwise", () => {
    const held = {
      ...item,
      currentHolderId: "u-holder",
      status: "checked_out" as ItemStatus,
    };
    const returned = notificationFor(
      held,
      { nextStatus: "available" },
      null,
      null
    );
    expect(returned?.type).toBe("inventory_item_returned");
    expect(returned?.link).toBe("/inventory/i-1");

    const closed = notificationFor(
      { ...held, status: "reserved" as ItemStatus },
      { nextStatus: "retired" },
      null,
      null
    );
    expect(closed?.type).toBe("inventory_request_closed");
  });

  it("names a walk-in holder by address, which yields an email and no row", () => {
    // A hold on an address with no account is exactly who email exists for:
    // the bell needs an account id, the inbox does not.
    const notice = notificationFor(
      item,
      { nextStatus: "reserved", pickupBy: new Date("2026-09-20T00:00:00Z") },
      { accountId: null, email: "walkin@oregonstate.edu" },
      null
    );
    expect(notice?.type).toBe("inventory_request_approved");
    expect(notice?.recipient).toEqual({
      accountId: null,
      email: "walkin@oregonstate.edu",
    });
    expect(toNotificationRow(notice)).toBeNull();
  });

  it("reaches the previous holder's address on a release", () => {
    const returned = notificationFor(
      {
        ...item,
        currentHolderEmail: "holder@oregonstate.edu",
        currentHolderId: "u-holder",
        status: "checked_out" as ItemStatus,
      },
      { nextStatus: "available" },
      null,
      null
    );
    expect(returned?.recipient).toEqual({
      accountId: "u-holder",
      email: "holder@oregonstate.edu",
    });
    expect(toNotificationRow(returned)?.userId).toBe("u-holder");
  });

  it("says nothing when a release was not from a hold", () => {
    expect(
      notificationFor(
        item,
        { nextStatus: "available", requestItemId: "line-1" },
        { accountId: "u-holder", email: null },
        null
      )
    ).toBeNull();
  });
});

// The bell shows the message under the title (#957), so a message that only
// says the title again is empty there. An emailed notice keeps its sentence in
// `emailMessage`, since an email needs a body under its subject.
describe("a bell message says only what the title does not", () => {
  const holder = { accountId: "u-holder", email: "holder@oregonstate.edu" };
  const held = {
    ...item,
    currentHolderEmail: holder.email,
    currentHolderId: holder.accountId,
    status: "checked_out" as ItemStatus,
  };

  it("leaves a denial with no comment empty in the bell, worded in the email", () => {
    const notice = notificationFor(item, { nextStatus: "available" }, null, {
      outcome: "rejected",
      requesterEmail: "req@oregonstate.edu",
      requesterId: "u-req",
    });
    expect(notice?.message).toBe("");
    expect(notice?.emailMessage).toBe(
      "Your request for Oculus Quest 3 was denied."
    );
  });

  it("puts a denial's comment in both", () => {
    const notice = notificationFor(
      item,
      { comment: "Out of scope this term", nextStatus: "available" },
      null,
      { outcome: "rejected", requesterEmail: null, requesterId: "u-req" }
    );
    expect(notice?.message).toBe("Out of scope this term");
    expect(notice?.emailMessage).toBe("Out of scope this term");
  });

  it("leaves a checkout empty in the bell, worded in the email", () => {
    const notice = notificationFor(
      item,
      { dueAt: new Date("2026-09-01T12:00:00Z"), nextStatus: "checked_out" },
      holder,
      null
    );
    expect(notice?.message).toBe("");
    expect(notice?.emailMessage).toBe("Oculus Quest 3 is now in your hands.");
  });

  it("leaves a return, and a close with no comment, empty", () => {
    expect(
      notificationFor(held, { nextStatus: "available" }, null, null)?.message
    ).toBe("");
    const closed = notificationFor(
      { ...held, status: "reserved" as ItemStatus },
      { nextStatus: "retired" },
      null,
      null
    );
    expect(closed?.message).toBe("");
    expect(
      notificationFor(
        { ...held, status: "reserved" as ItemStatus },
        { comment: "Item lost", nextStatus: "retired" },
        null,
        null
      )?.message
    ).toBe("Item lost");
  });

  it("leaves custom line notices with no note empty, and words an emailed denial", () => {
    const line = {
      name: "Thermal camera",
      note: null,
      requesterEmail: "req@oregonstate.edu",
      requesterId: "u-req",
    };
    expect(customLineNotification("sourcing", line).message).toBe("");
    expect(customLineNotification("sourcing_note", line).message).toBe("");
    const denied = customLineNotification("rejected", line);
    expect(denied.message).toBe("");
    expect(denied.emailMessage).toBe(
      "Your request for Thermal camera was denied."
    );
  });

  it("leaves both overdue notices empty", () => {
    const now = new Date("2026-08-12T00:00:00Z").getTime();
    const past = new Date("2026-08-01T00:00:00Z");
    const rows = overdueNotifications(
      [
        {
          dueAt: past,
          itemId: "i-1",
          itemName: "Raspberry Pi 5",
          pickupBy: null,
          status: "checked_out",
          userId: "u-1",
        },
        {
          dueAt: null,
          itemId: "i-2",
          itemName: "FLIR One",
          pickupBy: past,
          status: "reserved",
          userId: "u-1",
        },
      ],
      now
    );
    expect(rows.map((row) => row.message)).toEqual(["", ""]);
  });

  it("keeps the email body off the bell row", () => {
    const notice = notificationFor(
      item,
      { nextStatus: "checked_out" },
      holder,
      null
    );
    expect(toNotificationRow(notice)).toEqual({
      link: "/my/items?filter=open",
      message: "",
      title: "Checked out: Oculus Quest 3. Due soon.",
      type: "inventory_item_checked_out",
      userId: "u-holder",
    });
  });
});

describe("overdueNotifications", () => {
  const NOW = new Date("2026-08-12T00:00:00Z").getTime();
  const past = new Date("2026-08-01T00:00:00Z");
  const candidate = {
    dueAt: past,
    itemId: "i-1",
    itemName: "Raspberry Pi 5",
    pickupBy: null,
    status: "checked_out",
    userId: "u-1",
  };

  it("collapses the same person appearing in both scans", () => {
    // The request scan and the hold scan deliberately overlap, because a
    // teammate can collect an item someone else requested. When they are the
    // same person the row comes back twice.
    expect(overdueNotifications([candidate, candidate], NOW)).toHaveLength(1);
  });

  it("keeps two different people for the same item", () => {
    expect(
      overdueNotifications([candidate, { ...candidate, userId: "u-2" }], NOW)
    ).toHaveLength(2);
  });

  it("emits nothing for a deadline that has not passed", () => {
    expect(
      overdueNotifications(
        [{ ...candidate, dueAt: new Date("2026-12-01") }],
        NOW
      )
    ).toEqual([]);
  });

  it("tells a missed pickup apart from a missed return", () => {
    const [pickup] = overdueNotifications(
      [{ ...candidate, dueAt: null, pickupBy: past, status: "reserved" }],
      NOW
    );
    expect(pickup.type).toBe("inventory_pickup_overdue");
    const [checkout] = overdueNotifications([candidate], NOW);
    expect(checkout.type).toBe("inventory_checkout_overdue");
  });
});

describe("notificationFor: silent", () => {
  it("writes nothing when the transition is silent, even a reservation", () => {
    // The fulfill path reserves each linked item through transitionItem and
    // then writes one notice for the whole fulfillment; the per-item
    // "Reserved" notices would be noise on top of it.
    expect(
      notificationFor(
        { ...item, status: "available" },
        {
          nextStatus: "reserved",
          pickupBy: new Date("2026-10-01T00:00:00Z"),
          silent: true,
        },
        { accountId: "u-requester", email: null },
        null
      )
    ).toBeNull();
  });
});

describe("customLineNotification", () => {
  const base = {
    name: "Thermal camera",
    note: null,
    requesterEmail: "req@oregonstate.edu",
    requesterId: "u-req",
  };

  it("says staff are sourcing, carrying the note verbatim when there is one", () => {
    const withNote = customLineNotification("sourcing", {
      ...base,
      note: "Ordered from the vendor, two weeks",
    });
    expect(withNote).toEqual({
      recipient: { accountId: "u-req", email: "req@oregonstate.edu" },
      type: "inventory_custom_sourcing",
      title: "Sourcing: Thermal camera",
      message: "Ordered from the vendor, two weeks",
      link: "/my/items?filter=open",
    });
    expect(customLineNotification("sourcing", base).message).toBe("");
    // Whitespace is not a note.
    expect(
      customLineNotification("sourcing", { ...base, note: "   " }).message
    ).toBe("");
  });

  it("announces a rewritten sourcing note as an update", () => {
    const row = customLineNotification("sourcing_note", {
      ...base,
      note: "Slipped to next month",
    });
    expect(row.type).toBe("inventory_custom_sourcing_note");
    expect(row.title).toBe("Update on Thermal camera");
    expect(row.message).toBe("Slipped to next month");
  });

  it("names every item a fulfillment linked, and the pickup deadline when reserved", () => {
    const reserved = customLineNotification("fulfilled", {
      ...base,
      items: [{ name: "FLIR One" }, { name: "FLIR One (2)" }],
      note: "Both on the shelf by the door",
      pickupBy: new Date("2026-10-01T12:00:00Z"),
    });
    expect(reserved.type).toBe("inventory_custom_fulfilled");
    expect(reserved.message).toContain(
      "FLIR One, FLIR One (2) reserved for you"
    );
    expect(reserved.message).toContain("2026");
    expect(reserved.message).toContain("Both on the shelf by the door");
    expect(reserved.link).toBe("/my/items?filter=open");

    const unreserved = customLineNotification("fulfilled", {
      ...base,
      items: [{ name: "FLIR One" }],
      pickupBy: null,
    });
    expect(unreserved.message).toBe("FLIR One now in the inventory.");
    expect(unreserved.link).toBe("/my/items?filter=closed");
  });

  it("carries the reason on a rejection", () => {
    const row = customLineNotification("rejected", {
      ...base,
      note: "Out of budget this term",
    });
    expect(row.type).toBe("inventory_custom_rejected");
    expect(row.message).toBe("Out of budget this term");
    expect(row.link).toBe("/my/items?filter=closed");
  });
});

const someId = fc.option(fc.constantFrom("u", "v", ""), { nil: null });
const someDay = fc.option(
  fc.date({
    max: new Date("2099-01-01T00:00:00Z"),
    min: new Date("2007-01-01T00:00:00Z"),
    noInvalidDate: true,
  }),
  { nil: null }
);
const someStatus = fc.constantFrom(...INVENTORY_ITEM_STATUSES);
const someText = fc.option(trickyText({ maxLength: 20 }), { nil: null });

describe("notificationFor, on generated transitions", () => {
  test.prop([
    fc.record({
      currentHolderEmail: someId,
      currentHolderId: someId,
      currentRequestItemId: someId,
      id: fc.constant("i-1"),
      name: fc.constant("Oculus Quest 3"),
      status: someStatus,
    }),
    fc.record({
      comment: someText,
      dueAt: someDay,
      nextStatus: someStatus,
      pickupBy: someDay,
      pickupFrom: someDay,
      pickupNote: someText,
      pickupPlace: someText,
      requestItemId: someId,
    }),
    fc.option(fc.record({ accountId: someId, email: someId }), { nil: null }),
    fc.option(
      fc.record({
        outcome: fc.constantFrom("rejected", "cancelled"),
        requesterEmail: someId,
        requesterId: someId,
      }),
      { nil: null }
    ),
    fc.option(fc.constant("capstone@oregonstate.edu"), { nil: null }),
  ])(
    "writes a bell row of bell fields only",
    (prev, input, holder, closed, inbox) => {
      const notice = notificationFor(prev, input, holder, closed, inbox);
      const row = toNotificationRow(notice);
      expect(row === null).toBe(!notice?.recipient.accountId);
      if (row) {
        expect(Object.keys(row).sort()).toEqual([
          "link",
          "message",
          "title",
          "type",
          "userId",
        ]);
      }
    }
  );
});

describe("a reservation's notice, on generated terms", () => {
  const day = fc.date({
    max: new Date("2099-01-01T00:00:00Z"),
    min: new Date("2007-01-01T00:00:00Z"),
    noInvalidDate: true,
  });
  test.prop([
    fc.option(day, { freq: 2, nil: null }),
    fc.option(day, { freq: 2, nil: null }),
    someText,
    someText,
    fc.option(fc.constant("capstone@oregonstate.edu"), { nil: null }),
  ])(
    "says the pickup day once in the bell, and every term in the email",
    (pickupFrom, pickupBy, pickupPlace, pickupNote, inbox) => {
      const notice = notificationFor(
        { ...item, status: "available" },
        {
          nextStatus: "reserved",
          pickupBy,
          pickupFrom,
          pickupNote,
          pickupPlace,
        },
        { accountId: "u-holder", email: null },
        null,
        inbox
      );
      const said = `${notice?.title}\n${notice?.message}`;
      expect(said.split("Pick up by").length - 1).toBe(pickupBy ? 1 : 0);
      expect(
        notice?.emailMessage?.startsWith(
          "Your request for Oculus Quest 3 was approved."
        )
      ).toBe(true);
      expect(notice?.message).not.toContain("was approved");
      for (const term of [pickupPlace?.trim(), pickupNote?.trim()]) {
        if (term) {
          expect(notice?.emailMessage).toContain(term);
          expect(notice?.message).toContain(term);
        }
      }
    }
  );
});
