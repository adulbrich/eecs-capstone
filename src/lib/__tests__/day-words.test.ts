import { fc, test } from "@fast-check/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDayWords } from "#/lib/day-words";

const LA = "America/Los_Angeles";
// Monday Dec 21, 2026, 12:45 PM in Corvallis.
const NOW = new Date("2026-12-21T20:45:00Z");

describe("formatDayWords", () => {
  it.each([
    ["2026-12-21T18:45:13Z", "Today, 10:45 AM"],
    ["2026-12-21T08:00:00Z", "Today, 12:00 AM"],
    ["2026-12-20T23:59:00Z", "Yesterday, 3:59 PM"],
    ["2026-12-20T00:02:51Z", "Saturday, 4:02 PM"],
    ["2026-12-15T21:37:44Z", "Tuesday, 1:37 PM"],
    ["2026-12-14T21:37:44Z", "Dec 14, 1:37 PM"],
    ["2026-01-02T17:05:00Z", "Jan 2, 9:05 AM"],
    ["2025-12-14T21:37:44Z", "Dec 14, 2025, 1:37 PM"],
  ])("says %s as %s", (at, words) => {
    expect(formatDayWords(new Date(at), NOW, LA)).toBe(words);
  });

  it("counts days in the reader's zone, not UTC's", () => {
    // 11:30 PM on the 20th in Corvallis is 7:30 AM on the 21st in UTC.
    const at = new Date("2026-12-21T07:30:00Z");
    expect(formatDayWords(at, NOW, LA)).toBe("Yesterday, 11:30 PM");
    expect(formatDayWords(at, NOW, "UTC")).toBe("Today, 7:30 AM");
  });

  it("names a weekday across New Year, and the year once past the week", () => {
    const at = new Date("2026-12-31T20:00:00Z");
    expect(formatDayWords(at, new Date("2027-01-02T20:00:00Z"), LA)).toBe(
      "Thursday, 12:00 PM"
    );
    expect(formatDayWords(at, new Date("2027-01-10T20:00:00Z"), LA)).toBe(
      "Dec 31, 2026, 12:00 PM"
    );
  });

  it("counts a day across the spring clock change as one day", () => {
    // Saturday noon PST to Monday noon PDT is 47 hours and two days.
    expect(
      formatDayWords(
        new Date("2026-03-07T20:00:00Z"),
        new Date("2026-03-09T19:00:00Z"),
        LA
      )
    ).toBe("Saturday, 12:00 PM");
  });

  describe("with no zone given", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("counts in the runtime's own zone", () => {
      const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const at = new Date("2026-12-20T23:59:00Z");
      expect(formatDayWords(at, NOW)).toBe(formatDayWords(at, NOW, own));
    });

    it("does not name a zone the runtime resolves as Etc/Unknown", () => {
      // What a browser that cannot tell its zone reports. Passed back to
      // `Intl.DateTimeFormat` it throws a RangeError, in the bell's effect.
      const resolved = Intl.DateTimeFormat.prototype.resolvedOptions;
      vi.spyOn(
        Intl.DateTimeFormat.prototype,
        "resolvedOptions"
      ).mockImplementation(function (this: Intl.DateTimeFormat) {
        return { ...resolved.call(this), timeZone: "Etc/Unknown" };
      });
      expect(() =>
        formatDayWords(new Date("2026-12-20T23:59:00Z"), NOW)
      ).not.toThrow();
    });
  });

  it("gives a time ahead of the clock today's words or a date, never a weekday", () => {
    expect(formatDayWords(new Date("2026-12-21T21:45:00Z"), NOW, LA)).toBe(
      "Today, 1:45 PM"
    );
    expect(formatDayWords(new Date("2026-12-23T20:45:00Z"), NOW, LA)).toBe(
      "Dec 23, 12:45 PM"
    );
  });
});

// Zones at both ends of the offsets, a half-hour one and a half-hour DST.
const zone = fc.constantFrom(
  "UTC",
  LA,
  "Pacific/Kiritimati",
  "Pacific/Pago_Pago",
  "Asia/Kolkata",
  "Australia/Lord_Howe"
);
const instant = fc.date({
  max: new Date("2100-01-01T00:00:00Z"),
  min: new Date("2000-01-01T00:00:00Z"),
  noInvalidDate: true,
});
// Mostly within a fortnight of `now`, where the words change.
const nearby = (now: Date) =>
  fc
    .integer({ max: 14 * 24 * 60, min: -2 * 24 * 60 })
    .map((minutes) => new Date(now.getTime() - minutes * 60_000));

/** The calendar day an instant falls on in a zone, as a day number. */
function dayNumber(at: Date, timeZone: string): number {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  })
    .format(at)
    .split("-")
    .map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

const CLOCK = / (?:[1-9]|1[0-2]):[0-5]\d (?:AM|PM)$/u;
const YEAR = /, \d{4}, /u;

describe("formatDayWords, on generated times", () => {
  test.prop([
    instant.chain((now) => fc.tuple(fc.constant(now), nearby(now))),
    zone,
  ])(
    "ends on a clock time with plain spaces, and says today only for today",
    ([now, at], timeZone) => {
      const words = formatDayWords(at, now, timeZone);
      expect(words).toMatch(CLOCK);
      expect(words).not.toMatch(/[\u00a0\u202f]/u);
      const daysAgo = dayNumber(now, timeZone) - dayNumber(at, timeZone);
      expect(words.startsWith("Today, ")).toBe(daysAgo === 0);
      expect(words.startsWith("Yesterday, ")).toBe(daysAgo === 1);
    }
  );

  test.prop([instant, instant, zone])(
    "shows the year only past the week and in another year",
    (at, now, timeZone) => {
      const words = formatDayWords(at, now, timeZone);
      const daysAgo = dayNumber(now, timeZone) - dayNumber(at, timeZone);
      const year = (d: Date) =>
        new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" }).format(
          d
        );
      const inWeek = daysAgo >= 0 && daysAgo < 7;
      expect(YEAR.test(words)).toBe(!inWeek && year(at) !== year(now));
    }
  );
});
