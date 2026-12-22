/**
 * When a notice arrived, in the words the bell uses (#957): "Today, 10:45 AM",
 * "Yesterday, 4:02 PM", the weekday for the rest of the last week
 * ("Saturday, 4:02 PM"), then "Dec 14, 1:37 PM", and "Dec 14, 2025, 1:37 PM"
 * once the year differs. Days are counted in `timeZone`, the reader's own by
 * default, so "Today" means the reader's today. A time ahead of `now`, from a
 * clock running fast, is today's or a date, never a weekday.
 *
 * The default is the runtime's own zone, left unnamed: a browser that cannot
 * tell its zone resolves it to "Etc/Unknown", which `Intl.DateTimeFormat`
 * refuses when it is passed back, and the bell's effect would throw.
 *
 * English, the app's only language, and pure: the caller passes `now`.
 */

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const formats = new Map<string, Intl.DateTimeFormat>();

function formatIn(timeZone: string | undefined): Intl.DateTimeFormat {
  let format = formats.get(timeZone ?? "");
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      hour: "numeric",
      hour12: true,
      minute: "2-digit",
      month: "numeric",
      timeZone,
      weekday: "long",
      year: "numeric",
    });
    formats.set(timeZone ?? "", format);
  }
  return format;
}

interface Moment {
  day: number;
  month: number;
  /** "4:02 PM", built from parts so the space is a plain one on every ICU. */
  time: string;
  weekday: string;
  year: number;
}

function momentOf(instant: Date, timeZone: string | undefined): Moment {
  const parts = Object.fromEntries(
    formatIn(timeZone)
      .formatToParts(instant)
      .map((part) => [part.type, part.value])
  );
  return {
    day: Number(parts.day),
    month: Number(parts.month),
    time: `${parts.hour}:${parts.minute} ${parts.dayPeriod}`,
    weekday: parts.weekday,
    year: Number(parts.year),
  };
}

export function formatDayWords(at: Date, now: Date, timeZone?: string): string {
  const then = momentOf(at, timeZone);
  const today = momentOf(now, timeZone);
  const daysAgo =
    (Date.UTC(today.year, today.month - 1, today.day) -
      Date.UTC(then.year, then.month - 1, then.day)) /
    DAY_MS;
  if (daysAgo === 0) {
    return `Today, ${then.time}`;
  }
  if (daysAgo === 1) {
    return `Yesterday, ${then.time}`;
  }
  if (daysAgo > 1 && daysAgo < WEEK_DAYS) {
    return `${then.weekday}, ${then.time}`;
  }
  const date = `${MONTHS[then.month - 1]} ${then.day}`;
  return then.year === today.year
    ? `${date}, ${then.time}`
    : `${date}, ${then.year}, ${then.time}`;
}
