import type { ReferralSource } from "./vocabularies";

/**
 * How a new proposer heard about EECS Capstone (#783): the answers' labels
 * and the words the dialog, the staff panel, the email and analytics share.
 * Client-safe, like `vocabularies.ts`, so the dialog and the staff section
 * read the same labels the server mails.
 */
export const REFERRAL_SOURCE_LABEL: Record<ReferralSource, string> = {
  colleague: "A colleague or past partner",
  osu_faculty_staff: "OSU faculty or staff",
  student_alum: "A student or alum",
  event: "An event",
  capstone_staff: "Contacted by capstone staff",
  web: "OSU website or web search",
  social: "LinkedIn or social media",
  returning: "I have worked with EECS Capstone before",
  osu_student: "I am an OSU student",
  other: "Other",
};

/** The "Who or where?" line's ceiling, checked by the server's validators. */
export const REFERRAL_DETAIL_MAX = 200;

/** The analytics row for a new proposer who left the question unanswered. */
export const REFERRAL_NOT_ANSWERED = "not_answered";

/**
 * What staff will do next, said in the submit dialog and again under "Your
 * actions" while a new proposer's project waits for review, there with the
 * address staff would write to.
 */
export function newProposerMeetingLine(address: string | null): string {
  const at = address ? ` at ${address}` : "";
  return `Staff review it next. If you are a new project partner, we may contact you${at} to set up a short meeting.`;
}

/**
 * The New proposer badge's hint. The app knows people, not organizations, so
 * a new contact at a returning sponsor is new; the hint says so where staff
 * read the badge.
 */
export const NEW_PROPOSER_HINT =
  "None of their projects has been approved yet. The app knows people, not organizations, so a new contact at a returning organization is new.";

/**
 * An answer's label. The column is `text`, so a value retired from the list
 * reads as itself rather than as nothing.
 */
export function referralLabel(source: string): string {
  return Object.hasOwn(REFERRAL_SOURCE_LABEL, source)
    ? REFERRAL_SOURCE_LABEL[source as ReferralSource]
    : source;
}

/** The answer, with the detail in parentheses when there is one. */
export function referralText(source: string, detail: string | null): string {
  const label = referralLabel(source);
  return detail ? `${label} (${detail})` : label;
}
