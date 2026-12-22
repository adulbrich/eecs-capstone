import { Link } from "@tanstack/react-router";
import { Signpost, X } from "lucide-react";
import { SupportEmailLink } from "./support-email-link";
import { Button } from "./ui/button";
import { Card } from "./ui/card";

/**
 * What a visitor the old PHP portal redirected here needs to know: the portal
 * moved, and their projects follow their email address. The home page shows it
 * for `?from=old-portal` only (DEPLOYMENT.md, 7a.9).
 *
 * "Missing one?" covers what a sign-in cannot bring up: a project an admin
 * filed for a partner, which carries the admin's address, and the drafts,
 * pending and rejected proposals the import left behind (DEPLOYMENT.md, 7a.7).
 */
export function MovedPortalCard({
  onDismiss,
  signedIn,
}: {
  onDismiss: () => void;
  signedIn: boolean;
}) {
  return (
    <Card className="flex items-start gap-3 p-4" role="note">
      <Signpost
        aria-hidden="true"
        className="text-brand-dark mt-0.5 size-5 shrink-0"
      />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 md:flex-row md:items-center md:justify-between md:gap-6">
        <div>
          <p className="font-medium">The project portal has moved here.</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {signedIn
              ? "Projects you submitted with this account's email address are in My Projects."
              : "Sign in with the same email address you used before to find your projects."}
          </p>
          <p className="text-muted-foreground mt-1 text-sm">
            Missing one? Contact capstone staff at{" "}
            {/* Whole, or the address breaks at its hyphen. */}
            <span className="whitespace-nowrap">
              <SupportEmailLink />.
            </span>
          </p>
        </div>
        <Button asChild size="sm">
          {signedIn ? (
            <Link to="/my/projects">My Projects</Link>
          ) : (
            <Link search={{ redirect: "/my/projects" }} to="/sign-in">
              Sign in
            </Link>
          )}
        </Button>
      </div>
      <Button
        aria-label="Dismiss"
        onClick={onDismiss}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <X />
      </Button>
    </Card>
  );
}
