import { useRouter } from "@tanstack/react-router";
import { FilePlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { clearProjectPageCache } from "#/lib/project-page-cache";
import type { RerunProject } from "#/lib/project-reruns";
import { useAction } from "#/lib/use-action";
import { duplicateProject } from "#/server/projects";
import { RerunLink } from "./project-reruns";
import { EMAIL_SKIP_HINT, SendEmailCheckbox } from "./send-email-checkbox";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
import { FieldError } from "./ui/field";

/**
 * "Duplicate as draft" and the dialog behind it (#489), shared by the staff
 * panel and the proposer's "Your actions" box.
 *
 * A `Dialog` and not `ConfirmDialog`, which is for destructive actions: this
 * one leaves the original alone. It says what is copied and what is not, and
 * names the copies that already exist, since a second one is allowed but is
 * usually a mistake.
 *
 * Staff land on the draft's page, where its Proposer and Mentor sections are.
 * The proposer lands on its form, because editing it is the next step.
 */
export function DuplicateProjectButton({
  copies,
  emailAddress,
  projectId,
  variant,
  viewerIsStaff,
}: {
  copies: readonly RerunProject[];
  /**
   * Whom staff are about to email, null for no address on file. Left out when
   * nobody would be: the proposer duplicating their own, staff included.
   */
  emailAddress?: string | null;
  projectId: string;
  variant: "default" | "outline";
  viewerIsStaff: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [sendEmail, setSendEmail] = useState(true);
  // Back, or a link to an existing copy, still works while the write is in
  // flight, and someone who left is not pulled away from what they opened.
  // The path and not the mount, since this stays on screen until the next
  // page has loaded. The project page remounts this for each project.
  const [mountedOn] = useState(() => router.latestLocation.pathname);
  // A second click in the same tick would create a second draft;
  // `use-action.ts` says why the hook's ref is what stops it (#443).
  const { busy, error, run, setError } = useAction({
    fallback: "Could not duplicate the project",
  });

  // Every way the user opens or closes it comes through here, Cancel
  // included, so a write in flight cannot be closed out from under itself
  // (#426) and no unchecked box or old refusal is there on the next open.
  function onOpenChange(next: boolean) {
    if (busy) {
      return;
    }
    setError(null);
    setSendEmail(true);
    setOpen(next);
  }

  function onConfirm() {
    void run(async () => {
      const { id, imageFailed } = await duplicateProject({
        data: { id: projectId, sendEmail },
      });
      if (imageFailed) {
        toast.warning(
          "Draft created without the image, which could not be copied. Upload it again from the edit form."
        );
      } else {
        toast.success("Draft created.");
      }
      // Closed first: left open, it would offer the same duplicate again to
      // someone still here because their next page is loading.
      setOpen(false);
      if (router.latestLocation.pathname === mountedOn) {
        await router.navigate({
          params: { projectId: id },
          to: viewerIsStaff
            ? "/projects/$projectId"
            : "/projects/$projectId/edit",
        });
      }
      // The original now has one more copy than its cached page lists.
      clearProjectPageCache(router, projectId);
    });
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogTrigger asChild>
        <Button size="sm" type="button" variant={variant}>
          <FilePlus aria-hidden="true" />
          Duplicate as draft
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Duplicate as a new draft?</DialogTitle>
          <DialogDescription>
            The text, image, categories and programs are copied. The mentor,
            sponsorship, private notes and comments are not.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {copies.length > 0 && (
            <div className="text-sm">
              <p className="font-medium">Already duplicated</p>
              <ul className="mt-1 space-y-1.5">
                {copies.map((copy) => (
                  <li key={copy.id}>
                    <RerunLink project={copy} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {emailAddress !== undefined && (
            <SendEmailCheckbox
              address={emailAddress}
              checked={sendEmail}
              disabled={busy}
              hint={EMAIL_SKIP_HINT.withBell}
              onCheckedChange={setSendEmail}
            />
          )}
          <FieldError message={error} />
        </DialogBody>
        <DialogFooter>
          <Button
            disabled={busy}
            onClick={() => onOpenChange(false)}
            type="button"
            variant="outline"
          >
            Cancel
          </Button>
          {/* `!open` covers the fade out, when the write is done and the
              button still takes a click. */}
          <Button disabled={busy || !open} onClick={onConfirm} type="button">
            {busy ? "Duplicating..." : "Duplicate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
