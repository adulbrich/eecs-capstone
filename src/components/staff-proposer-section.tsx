import { useState } from "react";
import { NEW_PROPOSER_HINT } from "#/lib/referral";
import { useAction } from "#/lib/use-action";
import { updateProjectProposer } from "#/server/projects";
import type { ProposerForEdit } from "#/server/projects-queries";
import { PanelSection } from "./panel";
import { ProposerPicker } from "./proposer-picker";
import { ProposerSummary } from "./proposer-summary";
import type { ReferralDraft } from "./referral-fields";
import { ReferralFields, referralPayload } from "./referral-fields";
import { EMAIL_SKIP_HINT } from "./send-email-checkbox";
import { SendEmailDialog } from "./send-email-dialog";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { FieldError } from "./ui/field";
import { Label } from "./ui/label";

/**
 * The staff edit of the proposer link, as a section of the staff panel (#322),
 * and of the student-proposed mark, which says who proposed the project and
 * so lives here rather than under Mentor (#336). Link, reassign, unlink and
 * the mark each take one Save and write one edit-log row through
 * `updateProjectProposer`, the only writer of the address after create.
 *
 * The saved record is the panel's: the transition dialog reads the address
 * too, so the panel loads it once and reloads it after a save through
 * `onSaved`, rather than this section holding a second copy that could go
 * stale under the dialog. The draft is local. `ProposerPicker` snapshots the
 * saved address at mount to decide whether the field is locked, so the body
 * is keyed on that address: a save that changes it remounts the picker, which
 * re-locks it against the new link, and drops a draft that no longer applies.
 * The checkbox draft rides on the same key: the two are saved together, so a
 * remount always lands on the value that was just saved.
 *
 * A save that changes the address to a new one emails it and writes the new
 * proposer's bell row, so that save goes through a confirm carrying the skip
 * (#379); the mark alone, the same address, or an unlink saves without one,
 * and the server mails nobody for those (#385).
 *
 * How the proposer heard about us (#783) is saved under the same Save, for
 * staff to fill in when the proposer skipped it or staff created the project.
 * It is sent only when staff changed it: this record never refetches on its
 * own, so a pair sent back unchanged from a tab opened before the proposer
 * answered would clear the answer. The New proposer badge reads the page's
 * flag rather than this record, for the same reason.
 */
export function StaffProposerSection({
  loadError,
  onSaved,
  projectId,
  proposer,
  proposerIsNew,
}: {
  /** Why the panel's load failed, if it did; shown in place of the draft. */
  loadError: string | null;
  onSaved: () => Promise<void>;
  projectId: string;
  /** Null until the panel's load has answered. Save stays disabled until then. */
  proposer: ProposerForEdit | null;
  /** Null when nobody is on file: no badge either way. */
  proposerIsNew: boolean | null;
}) {
  return (
    <PanelSection title="Proposer">
      {proposerIsNew && (
        <div className="mb-3 space-y-1">
          <Badge>New proposer</Badge>
          <p className="text-muted-foreground text-xs">{NEW_PROPOSER_HINT}</p>
        </div>
      )}
      {proposer ? (
        <ProposerDraft
          key={proposer.email}
          onSaved={onSaved}
          projectId={projectId}
          proposer={proposer}
        />
      ) : (
        <>
          <FieldError message={loadError} />
          {loadError ? null : (
            <p className="text-muted-foreground text-sm">
              Loading the proposer...
            </p>
          )}
        </>
      )}
    </PanelSection>
  );
}

function ProposerDraft({
  onSaved,
  projectId,
  proposer,
}: {
  onSaved: () => Promise<void>;
  projectId: string;
  proposer: ProposerForEdit;
}) {
  const [email, setEmail] = useState(proposer.email);
  const [studentProposed, setStudentProposed] = useState(
    proposer.studentProposed
  );
  // Staff's edit of the pair, null until they touch it. Untouched, it shows
  // the record, so an answer that arrives with the reread after another save
  // shows up and is not sent back as a clear. The draft is keyed on the
  // address alone, and a remount would throw away the other fields' edits.
  const [referralEdit, setReferralEdit] = useState<ReferralDraft | null>(null);
  const referral = referralEdit ?? {
    detail: proposer.referralDetail ?? "",
    source: proposer.referralSource,
  };
  const referralSent = referralPayload(referral);
  const referralChanged =
    referralSent.source !== proposer.referralSource ||
    referralSent.detail !==
      (proposer.referralSource ? proposer.referralDetail : null);
  // A second activation in the same tick would mail the proposer twice;
  // `use-action.ts` says why the hook's ref is what stops it (#443).
  const { busy, error, run } = useAction({ fallback: "Save failed" });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const trimmed = email.trim();
  const pendingChange =
    trimmed !== proposer.email ||
    studentProposed !== proposer.studentProposed ||
    referralChanged;
  // Compared after lowercasing, as the server compares: a case-only retype
  // is not a change there and mails nobody.
  const announces = trimmed !== "" && trimmed.toLowerCase() !== proposer.email;

  function save(sendEmail: boolean) {
    const sent = referralEdit;
    return run(async () => {
      await updateProjectProposer({
        data: {
          id: projectId,
          proposerEmail: trimmed,
          // Only when staff changed it: absent leaves the stored pair alone.
          ...(referralChanged ? { referral: referralSent } : {}),
          sendEmail,
          studentProposed,
        },
      });
      setConfirmOpen(false);
      await onSaved();
      // Only the edit this save sent: one typed while it was in flight stays.
      setReferralEdit((current) => (current === sent ? null : current));
    });
  }

  return (
    <div className="space-y-3">
      <ProposerSummary proposer={proposer} />
      <ProposerPicker
        accountLinked={proposer.accountLinked}
        accountName={proposer.accountName}
        onChange={setEmail}
        value={email}
      />
      <p className="text-muted-foreground text-xs">
        Saving a new address emails it; the confirm that opens lets you skip the
        email.
      </p>
      <div className="space-y-1">
        <Label className="font-normal">
          <Checkbox
            checked={studentProposed}
            onCheckedChange={(checked) => setStudentProposed(checked === true)}
          />
          Student proposed
        </Label>
        <p className="text-muted-foreground text-xs">
          Shown as a badge on the card and project page.
        </p>
      </div>
      <ReferralFields
        idPrefix="staff-proposer"
        onChange={setReferralEdit}
        value={referral}
      />
      <p className="text-muted-foreground text-xs">
        Only visible to staff. The proposer answers once, on their first submit;
        fill it in when they skipped it or staff created the project.
      </p>
      {!confirmOpen && <FieldError message={error} />}
      <Button
        // Nothing to save until the draft differs from the record, and no
        // save while one is in flight: a second click would race the reload.
        disabled={busy || !pendingChange}
        onClick={() => (announces ? setConfirmOpen(true) : void save(true))}
        size="sm"
        type="button"
      >
        {busy ? "Saving..." : "Save proposer"}
      </Button>
      <SendEmailDialog
        address={trimmed}
        busy={busy}
        confirmLabel="Save proposer"
        description={`This assigns the project to ${trimmed}.`}
        error={error}
        hint={EMAIL_SKIP_HINT.withBell}
        onConfirm={(sendEmail) => void save(sendEmail)}
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        title="Save the proposer?"
      />
    </div>
  );
}
