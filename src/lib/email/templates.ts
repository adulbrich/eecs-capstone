import { referralText } from "../referral";

export interface RenderedEmail {
  html: string;
  subject: string;
  text: string;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

// Top-level so it is compiled once rather than per call.
const HTML_UNSAFE = /[&<>"']/gu;

/**
 * Escapes a value for interpolation into the HTML body. One regex pass over a
 * lookup table, so `&` cannot be double-escaped by a later rule. Only the HTML
 * alternative needs this; the plain-text body is never markup.
 */
export function escapeHtml(value: string): string {
  return value.replace(HTML_UNSAFE, (char) => HTML_ESCAPES[char] ?? char);
}

// `\s` takes CR, LF, U+2028 and U+2029 as well as spaces, tabs and a no-break
// space, but not U+0085 (next line), which Unicode also counts as a line break.
const WHITESPACE_RUN = /[\s\u{85}]+/gu;

/**
 * Text that must stay on one line: a subject, or a value the body quotes
 * inside a sentence. A title, an account name and a custom line's name all
 * accept line breaks, and one in the plain-text body would start a line of
 * the email's own, a fake call to action and its link included. Prose (a
 * description, a comment) keeps its paragraphs and is quoted instead
 * (`Quote`).
 */
export function oneLine(text: string): string {
  return text.replace(WHITESPACE_RUN, " ").trim();
}

/** A name or address on one line, or null when only whitespace was left. */
function oneLineOrNull(text: string | null): string | null {
  return text === null ? null : oneLine(text) || null;
}

/**
 * Words a person wrote, under the email's own label: a description, a
 * comment, a staff note, a ban reason. The text part opens every line of them
 * with "> ", as a mail client quotes a reply, and the HTML part puts them in a
 * blockquote, so no line of a proposer's description can pass for the email's
 * own, its call to action included. A link in them is still a link; the quote
 * says whose it is, and `layout` puts the email's own link above it.
 */
interface Quote {
  label: string;
  prose: string;
}

type Paragraph = string | Quote;

// Unicode's mandatory line breaks, CRLF as one: a mail client may break on
// any of them, and a line it breaks must still open with "> ".
const LINE_BREAK = /\r\n|[\n\v\f\r\u{85}\u{2028}\u{2029}]/u;

// Takes a CRLF blank line whole, counts a line of only whitespace (a no-break
// space included) as blank, and leaves the next paragraph's indent alone.
const BLANK_LINE = /\r?\n(?:[^\S\r\n]*\r?\n)+/u;

function quoteText({ label, prose }: Quote): string {
  const lines = prose
    .split(LINE_BREAK)
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`));
  return [label, ...lines].join("\n");
}

function quoteHtml({ label, prose }: Quote): string {
  const paragraphs = prose
    .split(BLANK_LINE)
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join("");
  return `<p>${escapeHtml(label)}</p><blockquote>${paragraphs}</blockquote>`;
}

const EXCERPT_LIMIT = 600;

/** A person's words, the first part of them when long, then where the rest is. */
function excerpt(
  label: string,
  text: string,
  truncationNote: string
): Paragraph[] {
  if (text.length <= EXCERPT_LIMIT) {
    return [{ label, prose: text }];
  }
  return [
    { label, prose: `${text.slice(0, EXCERPT_LIMIT)}...` },
    truncationNote,
  ];
}

function summarize(description: string | null): Paragraph[] {
  const trimmed = description?.trim() ?? "";
  if (!trimmed) {
    return ["Description: (No description provided.)"];
  }
  return excerpt(
    "Description:",
    trimmed,
    "Open the project to read the full proposal."
  );
}

/**
 * "Name (address)" on one line. A blank name falls back to the address, and a
 * blank address to "Unknown proposer", rather than opening with a space.
 */
function describeProposer(name: string | null, email: string | null): string {
  const shownName = oneLineOrNull(name);
  const shownEmail = oneLineOrNull(email);
  if (shownName && shownEmail) {
    return `${shownName} (${shownEmail})`;
  }
  return shownName ?? shownEmail ?? "Unknown proposer";
}

/**
 * Renders the shared shell: paragraphs and a single call to action. Every
 * paragraph is escaped for the HTML alternative because callers pass
 * user-supplied titles, descriptions, and staff comments through here.
 *
 * The call to action comes last, or above the first `Quote` when there is
 * one, so the email's own link is the first a reader meets. It is optional
 * for the messages that have no page to open (`projectDeletedEmail`).
 */
function layout(
  paragraphs: Paragraph[],
  cta: { label: string; url: string } | null
): { html: string; text: string } {
  const parts = paragraphs.map((p) =>
    typeof p === "string"
      ? { html: `<p>${escapeHtml(p)}</p>`, text: p }
      : { html: quoteHtml(p), text: quoteText(p) }
  );
  if (cta) {
    const firstQuote = paragraphs.findIndex((p) => typeof p !== "string");
    parts.splice(firstQuote === -1 ? parts.length : firstQuote, 0, {
      html: `<p><a href="${escapeHtml(cta.url)}">${escapeHtml(cta.label)}</a></p>`,
      text: `${cta.label}: ${cta.url}`,
    });
  }
  return {
    html: parts.map((p) => p.html).join(""),
    text: `${parts.map((p) => p.text).join("\n\n")}\n`,
  };
}

/**
 * The emailed sign-in code (#576).
 *
 * No call to action, which is the point rather than an omission. A link in this
 * message would be a magic link, and the reason ADR-0047 chose a code is that a
 * link opens in whatever browser the mail client picks, which is not the tab
 * that started the sign-in. It is also what makes a forwarded message useless
 * on its own: the reader has to go back to the tab they left open.
 *
 * The second paragraph is a safety warning, not filler. A code arriving
 * unbidden means somebody typed this address into the sign-in form, and the
 * one thing the owner must not do is pass it on.
 */
export function signInCodeEmail(input: { otp: string }): RenderedEmail {
  return {
    subject: "Your sign-in code",
    ...layout(
      [
        `Your sign-in code is ${input.otp}. Type it into the tab where you started signing in. It expires in five minutes.`,
        "If you did not ask to sign in, ignore this message and do not give the code to anyone. Nobody from the capstone office will ever ask you for it.",
      ],
      null
    ),
  };
}

/**
 * The staff inbox's notice of a submission. A new proposer (#783) gets a line
 * saying so, which is staff's cue to offer the meeting, and the answer to how
 * they heard about us when the project has one. The detail is the
 * proposer's own words inside a sentence, so it goes through `oneLine`: a
 * line break in it cannot start a line of the email's own.
 */
export function projectSubmittedEmail(input: {
  description: string | null;
  newProposer: boolean;
  proposerEmail: string | null;
  proposerName: string | null;
  referralDetail: string | null;
  referralSource: string | null;
  title: string;
  url: string;
}): RenderedEmail {
  const who = describeProposer(input.proposerName, input.proposerEmail);
  const title = oneLine(input.title);
  const lines = [`${who} submitted a project for review.`, `Title: ${title}`];
  if (input.newProposer) {
    lines.push("New proposer: none of their projects has been approved yet.");
  }
  if (input.referralSource) {
    lines.push(
      `Heard about us from: ${referralText(
        input.referralSource,
        oneLineOrNull(input.referralDetail)
      )}`
    );
  }
  return {
    subject: `New project submitted: ${title}`,
    ...layout([...lines, ...summarize(input.description)], {
      label: "Review the project",
      url: input.url,
    }),
  };
}

export function projectApprovedEmail(input: {
  comment: string | null;
  title: string;
  url: string;
}): RenderedEmail {
  const title = oneLine(input.title);
  const paragraphs: Paragraph[] = [
    `Your project "${title}" has been approved.`,
    "It will be published to the project list later. You will not receive another email when that happens.",
  ];
  const note = input.comment?.trim();
  if (note) {
    paragraphs.push({ label: "Note from the reviewer:", prose: note });
  }
  return {
    subject: `Your project was approved: ${title}`,
    ...layout(paragraphs, { label: "View your project", url: input.url }),
  };
}

/**
 * A bell row, mailed. The inventory notices already say the one thing the
 * recipient must do (pick up by a date, return by a date, ask again), so the
 * email carries the same words rather than a second copy that would drift.
 * A blank line in the message starts a new paragraph, which is how a
 * reservation keeps its window, place and note apart; a lone line break stays
 * inside its paragraph, as HTML would collapse it anyway.
 */
export function notificationEmail(input: {
  message: string;
  title: string;
  url: string;
}): RenderedEmail {
  return {
    subject: oneLine(input.title),
    ...layout(input.message.trim().split(BLANK_LINE), {
      label: "Open in the capstone app",
      url: input.url,
    }),
  };
}

/**
 * A student asked for equipment. To the staff inbox, beside the admin tile,
 * because the tile is a pull and the queue fills up unwatched without a push.
 */
export function inventoryRequestSubmittedEmail(input: {
  kind: "cart" | "custom";
  lines: string[];
  requesterEmail: string | null;
  requesterName: string | null;
  url: string;
}): RenderedEmail {
  const who = describeProposer(input.requesterName, input.requesterEmail);
  const shortName =
    oneLineOrNull(input.requesterName) ??
    oneLineOrNull(input.requesterEmail) ??
    "Unknown requester";
  const what = input.kind === "cart" ? "Borrow list" : "Custom request";
  return {
    subject: `${what} submitted: ${shortName}`,
    ...layout(
      [
        `${who} submitted a ${what.toLowerCase()}:`,
        input.lines.map((line) => `- ${oneLine(line)}`).join("\n"),
      ],
      { label: "Open the request queue", url: input.url }
    ),
  };
}

/** An admin changed what the account may do. */
export function roleChangedEmail(input: {
  role: string;
  url: string;
}): RenderedEmail {
  return {
    subject: `Your role is now ${input.role}`,
    ...layout(
      [
        `An administrator changed your capstone account's role to ${input.role}.`,
        "Sign out and back in if the change does not show yet.",
      ],
      { label: "Open the capstone app", url: input.url }
    ),
  };
}

/**
 * An admin banned the account. No link: a banned account cannot sign in, so
 * the only thing to offer is the reason and, when there is one, the end date.
 */
export function accountSuspendedEmail(input: {
  expiresAt: Date | null;
  reason: string;
}): RenderedEmail {
  const until = input.expiresAt
    ? `until ${new Date(input.expiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
    : "until an administrator lifts it";
  return {
    subject: "Your account was suspended",
    ...layout(
      [
        `An administrator suspended your capstone account ${until}.`,
        { label: "Reason:", prose: input.reason.trim() },
        "Reply to this email if you think this is a mistake.",
      ],
      null
    ),
  };
}

/** Staff linked a project to a new proposer. */
export function projectReassignedEmail(input: {
  title: string;
  url: string;
}): RenderedEmail {
  const title = oneLine(input.title);
  return {
    subject: `A project was assigned to you: ${title}`,
    ...layout(
      [
        `Staff made you the proposer of "${title}".`,
        "You can edit it, follow its review, and reply to staff comments from the project page.",
      ],
      { label: "View the project", url: input.url }
    ),
  };
}

/** Staff duplicated the recipient's project into a new draft (#489). */
export function projectDuplicatedEmail(input: {
  title: string;
  url: string;
}): RenderedEmail {
  const title = oneLine(input.title);
  return {
    subject: `Your project has a new draft: ${title}`,
    ...layout(
      [
        `Staff duplicated your project "${title}" as a new draft, so it can run again. The original stays as it is.`,
        "Update what the previous team finished and what is left, then submit the draft for review.",
      ],
      { label: "View the draft", url: input.url }
    ),
  };
}

/**
 * Staff named this address as the project's mentor. No account is needed to
 * receive it; the catalog shows the mentor's name once one exists.
 */
export function mentorNamedEmail(input: {
  title: string;
  url: string;
}): RenderedEmail {
  const title = oneLine(input.title);
  return {
    subject: `You were named as a mentor: ${title}`,
    ...layout(
      [
        `Capstone staff listed you as the mentor for "${title}".`,
        "If that is right, nothing is needed from you now; the team will be in touch once the project is assigned. If it is a mistake, reply to this email.",
      ],
      { label: "View the project", url: input.url }
    ),
  };
}

/** Staff hard-deleted a draft. No link: the row is gone. */
export function projectDeletedEmail(input: { title: string }): RenderedEmail {
  const title = oneLine(input.title);
  return {
    subject: `Your draft was deleted: ${title}`,
    ...layout(
      [
        `Your draft project "${title}" was deleted by staff.`,
        "Drafts are deleted outright rather than archived, so it cannot be restored. Reply to this email if that was a mistake.",
      ],
      null
    ),
  };
}

export function projectCommentEmail(input: {
  content: string;
  title: string;
  url: string;
}): RenderedEmail {
  const title = oneLine(input.title);
  return {
    subject: `New comment on your project: ${title}`,
    ...layout(
      [
        `Staff commented on "${title}".`,
        ...excerpt(
          "Comment:",
          input.content.trim(),
          "Open the project to read the rest."
        ),
      ],
      { label: "Read and reply", url: input.url }
    ),
  };
}

/**
 * The proposer replied, so staff are told. Addressed to the staff inbox, the
 * same mailbox that receives submissions, because the reply is the next thing
 * the review needs from staff and the bell reaches only the parent's author.
 */
export function proposerCommentEmail(input: {
  content: string;
  proposerEmail: string | null;
  proposerName: string | null;
  title: string;
  url: string;
}): RenderedEmail {
  const who = describeProposer(input.proposerName, input.proposerEmail);
  const title = oneLine(input.title);
  return {
    subject: `Comment from the proposer: ${title}`,
    ...layout(
      [
        `${who} commented on "${title}".`,
        ...excerpt(
          "Comment:",
          input.content.trim(),
          "Open the project to read the rest."
        ),
      ],
      { label: "Read and reply", url: input.url }
    ),
  };
}

/**
 * One field's line in `proposerEditsEmail`. `values` is null for a field the
 * email names without quoting; `src/lib/staff-edit-email.ts` decides which.
 */
export interface ProposerEditChange {
  label: string;
  /** The live value differs from the proposer's last save. */
  movedOn: boolean;
  values: { after: string; before: string; live: string } | null;
}

/**
 * A burst of proposer edits to an approved or published project (#839), to
 * the staff inbox. The edits are live already; this tells staff afterwards,
 * once per burst, with the net change. The fields named without a value say
 * why, so a reader of a forwarded copy knows where the rest is. `editors` is
 * more than one person only when staff reassigned the project mid-burst.
 */
export function proposerEditsEmail(input: {
  changes: readonly ProposerEditChange[];
  editors: readonly { email: string | null; name: string | null }[];
  span: string;
  title: string;
  url: string;
}): RenderedEmail {
  const who = input.editors
    .map((e) => describeProposer(e.name, e.email))
    .join(" and ");
  const title = oneLine(input.title);
  // `staffEditEmail` puts the values on one line to compare them; doing it
  // again costs nothing and keeps this template safe without it.
  const quotedLines = input.changes.flatMap((c) => {
    if (!c.values) {
      return [];
    }
    const line = `${c.label}: ${oneLine(c.values.before)} to ${oneLine(c.values.after)}.`;
    return [
      c.movedOn
        ? `${line} It has changed since and is now ${oneLine(c.values.live)}.`
        : line,
    ];
  });
  const named = input.changes
    .filter((c) => !c.values)
    .map((c) => (c.movedOn ? `${c.label} (changed again since)` : c.label));
  const paragraphs = [
    `${who} edited "${title}" after staff approved it: ${input.span}. The edits are already saved. What changed, from before the first save to after the last:`,
    ...quotedLines,
  ];
  if (named.length > 0) {
    const lead = quotedLines.length > 0 ? "Also changed" : "Changed";
    paragraphs.push(
      `${lead}: ${named.join(", ")}. The edit log has the text, which this email leaves out because the staff inbox is shared.`
    );
  }
  return {
    subject: `Proposer edited a project: ${title}`,
    ...layout(paragraphs, { label: "Open the edit log", url: input.url }),
  };
}

/**
 * Staff sent a submission back to draft. Unlike changes requested, the project
 * leaves review entirely, so the message says what to do next rather than what
 * to fix, and carries the staff comment when there is one (the server requires
 * one from staff, the force path does not).
 */
export function projectReturnedToDraftEmail(input: {
  comment: string | null;
  title: string;
  url: string;
}): RenderedEmail {
  const title = oneLine(input.title);
  const paragraphs: Paragraph[] = [
    `Your project "${title}" was returned to draft by staff.`,
  ];
  const note = input.comment?.trim();
  if (note) {
    paragraphs.push({ label: "Why:", prose: note });
  }
  paragraphs.push("Update the project and submit it again when it is ready.");
  return {
    subject: `Returned to draft: ${title}`,
    ...layout(paragraphs, { label: "Revise your project", url: input.url }),
  };
}

export function projectChangesRequestedEmail(input: {
  comment: string;
  title: string;
  url: string;
}): RenderedEmail {
  const title = oneLine(input.title);
  return {
    subject: `Changes requested: ${title}`,
    ...layout(
      [
        `Your project "${title}" needs changes before it can be approved.`,
        { label: "What needs to change:", prose: input.comment.trim() },
        "Update the project and submit it again for review.",
      ],
      { label: "Revise your project", url: input.url }
    ),
  };
}
