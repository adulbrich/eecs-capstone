import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { RerunProject } from "#/lib/project-reruns";
import { newProposerMeetingLine } from "#/lib/referral";
import { useAction } from "#/lib/use-action";
import {
  hardDeleteProject,
  returnToDraft,
  submitProject,
} from "#/server/projects";
import { ConfirmDialog } from "./confirm-dialog";
import { DuplicateProjectButton } from "./duplicate-project-button";
import type { ReferralDraft } from "./referral-fields";
import { ReferralFields, referralPayload } from "./referral-fields";
import { SectionHeading } from "./section-heading";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { FieldError } from "./ui/field";

interface Project {
  id: string;
  status: string;
}

/**
 * What the page knows about the viewer as a proposer (#783), from
 * `getProjectAs`. Whether the first submit asks how they heard about us, and
 * the address the meeting note names while a new proposer's project waits
 * for review, or null when there is no note.
 */
export interface ProposerPrompt {
  asksReferral: boolean;
  meetingAddress: string | null;
}

interface Props {
  /** Whether the project can be duplicated to run it again (#489). */
  canDuplicate: boolean;
  /**
   * What staff asked for the last time they sent the project back, or null
   * when the status is not changes requested or the note is missing. The
   * route reads it off the status history it already loads for the owner, so
   * the block can say what to change beside the button that resubmits.
   */
  changeRequest: string | null;
  /** The copies made of it already, for the duplicate dialog to name. */
  copies: readonly RerunProject[];
  onChanged: () => Promise<void>;
  project: Project;
  proposerPrompt: ProposerPrompt | null;
}

const NO_ANSWER: ReferralDraft = { detail: "", source: null };

export function OwnerProjectActions({
  canDuplicate,
  changeRequest,
  copies,
  project,
  onChanged,
  proposerPrompt,
}: Props) {
  const { busy, error, run, setError } = useAction({
    fallback: "Save failed",
  });
  const [asking, setAsking] = useState(false);
  const [referral, setReferral] = useState<ReferralDraft>(NO_ANSWER);

  function runTransition(action: "submit" | "withdraw") {
    void run(async () => {
      if (action === "submit") {
        await submitProject({ data: { id: project.id } });
      } else {
        await returnToDraft({ data: { id: project.id } });
      }
      await onChanged();
    });
  }

  // A new proposer's first submit goes through the dialog, which asks once
  // how they heard about us; every other submit and every resubmit does not
  // (#783). The server rechecks, so a stale page asking twice stores nothing.
  function startSubmit() {
    if (proposerPrompt?.asksReferral) {
      setError(null);
      setReferral(NO_ANSWER);
      setAsking(true);
      return;
    }
    runTransition("submit");
  }

  async function submitWithReferral() {
    const done = await run(async () => {
      await submitProject({
        data: { id: project.id, referral: referralPayload(referral) },
      });
      await onChanged();
    });
    if (done) {
      setAsking(false);
    }
  }

  // No try/catch and no busy of its own: ConfirmDialog owns the flight and
  // shows a refusal inside the dialog rather than behind it (#410).
  async function runDelete() {
    await hardDeleteProject({ data: { id: project.id } });
    window.location.href = "/my/projects";
  }

  const buttons: Array<{
    id: "submit" | "withdraw";
    label: string;
    show: boolean;
    variant?: "default" | "outline" | "destructive";
  }> = [
    {
      id: "submit",
      label:
        project.status === "changes_requested"
          ? "Resubmit for review"
          : "Submit for review",
      show:
        project.status === "draft" || project.status === "changes_requested",
      variant: "default",
    },
    {
      id: "withdraw",
      label: "Withdraw to draft",
      show: project.status === "submitted",
      variant: "outline",
    },
  ];

  const visible = buttons.filter((b) => b.show);
  if (visible.length === 0 && !canDuplicate && !error) {
    return null;
  }

  const sentBack = project.status === "changes_requested";
  const meetingAddress =
    project.status === "submitted"
      ? (proposerPrompt?.meetingAddress ?? null)
      : null;

  return (
    <Card asChild className="bg-secondary mt-6 p-4">
      <section>
        <SectionHeading>Your actions</SectionHeading>
        {/*
          The staff note, in the box that asks for the resubmit, so the
          proposer reads what to change before they are offered the button.
          The status history further down keeps the full record; this is the
          latest request only.
        */}
        {sentBack && (
          <div className="mt-2 text-sm">
            <p className="font-medium">Staff asked for changes</p>
            {changeRequest ? (
              <p className="text-muted-foreground mt-1 whitespace-pre-wrap">
                {changeRequest}
              </p>
            ) : (
              <p className="text-muted-foreground mt-1">
                No note was left. Check the status history below or ask staff.
              </p>
            )}
          </div>
        )}
        {meetingAddress && (
          <p className="text-muted-foreground mt-2 text-sm">
            {newProposerMeetingLine(meetingAddress)}
          </p>
        )}
        {canDuplicate && (
          <p className="text-muted-foreground mt-2 text-sm">
            To run this project again, duplicate it, update the text and submit
            it for review.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {canDuplicate && (
            // Keyed because the page is reused from one project to the next,
            // and an open dialog would otherwise act on the project it lands on.
            <DuplicateProjectButton
              copies={copies}
              key={project.id}
              projectId={project.id}
              variant="default"
              viewerIsStaff={false}
            />
          )}
          {sentBack && (
            <Button asChild size="sm" variant="outline">
              <Link
                params={{ projectId: project.id }}
                to="/projects/$projectId/edit"
              >
                Edit project
              </Link>
            </Button>
          )}
          {visible.map((b) => (
            <Button
              disabled={busy}
              key={b.id}
              onClick={() =>
                b.id === "submit" ? startSubmit() : runTransition(b.id)
              }
              size="sm"
              type="button"
              variant={b.variant ?? "outline"}
            >
              {b.label}
            </Button>
          ))}
          {project.status === "draft" && (
            <ConfirmDialog
              description="This cannot be undone."
              onConfirm={runDelete}
              title="Permanently delete this draft?"
            >
              <Button
                disabled={busy}
                size="sm"
                type="button"
                variant="destructive"
              >
                Delete draft
              </Button>
            </ConfirmDialog>
          )}
        </div>
        {!asking && <FieldError message={error} />}
        <Dialog
          onOpenChange={(open) => {
            if (!(open || busy)) {
              setAsking(false);
            }
          }}
          open={asking}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Submit for review?</DialogTitle>
              <DialogDescription>
                {newProposerMeetingLine(null)}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              <ReferralFields
                idPrefix="submit"
                onChange={setReferral}
                value={referral}
              />
              <p className="text-muted-foreground text-xs">
                Only visible to staff.
              </p>
              <FieldError message={error} />
            </DialogBody>
            <DialogFooter>
              <Button
                disabled={busy}
                onClick={() => setAsking(false)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <Button
                disabled={busy}
                onClick={() => void submitWithReferral()}
                type="button"
              >
                {busy ? "Submitting..." : "Submit for review"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </section>
    </Card>
  );
}
