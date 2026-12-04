import { REFERRAL_DETAIL_MAX, REFERRAL_SOURCE_LABEL } from "#/lib/referral";
import type { ReferralSource } from "#/lib/vocabularies";
import { REFERRAL_SOURCES } from "#/lib/vocabularies";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

/** Radix refuses `value=""`, so no answer is this sentinel (UI-CONVENTIONS). */
const NO_ANSWER = "_all_";

export interface ReferralDraft {
  detail: string;
  source: ReferralSource | null;
}

/**
 * How a proposer heard about EECS Capstone (#783): an optional answer, and
 * once one is chosen an optional "Who or where?" line. Clearing the answer
 * clears the line, so a draft never holds a detail with no answer, the rule
 * the server keeps too. The proposer's submit dialog and the staff Proposer
 * section render the same two fields.
 */
export function ReferralFields({
  idPrefix,
  onChange,
  value,
}: {
  /** Prefixes the control ids, so two of these on one page stay distinct. */
  idPrefix: string;
  onChange: (next: ReferralDraft) => void;
  value: ReferralDraft;
}) {
  const sourceId = `${idPrefix}-referral-source`;
  const detailId = `${idPrefix}-referral-detail`;
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={sourceId}>How did you hear about EECS Capstone?</Label>
        <Select
          onValueChange={(v) =>
            v === NO_ANSWER
              ? onChange({ detail: "", source: null })
              : onChange({ ...value, source: v as ReferralSource })
          }
          value={value.source ?? NO_ANSWER}
        >
          <SelectTrigger className="w-full" id={sourceId}>
            <SelectValue placeholder="No answer" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_ANSWER}>No answer</SelectItem>
            {REFERRAL_SOURCES.map((source) => (
              <SelectItem key={source} value={source}>
                {REFERRAL_SOURCE_LABEL[source]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {value.source && (
        <div className="space-y-1.5">
          <Label htmlFor={detailId}>Who or where? (optional)</Label>
          <Input
            id={detailId}
            maxLength={REFERRAL_DETAIL_MAX}
            onChange={(e) => onChange({ ...value, detail: e.target.value })}
            value={value.detail}
          />
        </div>
      )}
    </div>
  );
}

/** The draft as the server's `referral` takes it: trimmed, empty as null. */
export function referralPayload(draft: ReferralDraft): {
  detail: string | null;
  source: ReferralSource | null;
} {
  return {
    source: draft.source,
    detail: draft.source ? draft.detail.trim() || null : null,
  };
}
