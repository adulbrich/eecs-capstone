import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { BookOpen, Package } from "lucide-react";
import type { ReactNode } from "react";
import { z } from "zod";
import { MovedPortalCard } from "#/components/moved-portal-card";
import { Button } from "#/components/ui/button";
import { getSession } from "#/lib/auth-guards";
import { brand } from "#/lib/brand";
import {
  PROJECT_STATUS_DESCRIPTION,
  PROJECT_STATUS_LABEL,
  PROJECT_STATUSES_IN_DISPLAY_ORDER,
} from "#/lib/project-workflow";

const searchSchema = z.object({
  // Set by the old portal's redirect (DEPLOYMENT.md, 7a.9). Any other value
  // reads as absent, which is the plain page.
  from: z.literal("old-portal").optional().catch(undefined),
});

export const Route = createFileRoute("/_public/")({
  validateSearch: searchSchema,
  head: () => ({
    meta: [{ title: `${brand.institutionName} ${brand.programName}` }],
  }),
  loaderDeps: ({ search }) => ({ from: search.from }),
  // The session is read here, not with `useSignedIn`, so the served page
  // already knows: that hook reads signed out until it mounts, and would offer
  // "Sign in" to somebody who is. Only for a visitor the card is shown to. A
  // failed read counts as signed out: this page needs the database for nothing
  // else, so a card is no reason for it to fail.
  loader: async ({ deps }) => {
    if (deps.from !== "old-portal") {
      return { signedIn: false };
    }
    const session = await getSession().catch(() => null);
    return { signedIn: Boolean(session?.user) };
  },
  component: Home,
});

// The proposal's path, in display order, minus the archive: a landing page
// says where a proposal goes, not where it ends up years later. Label and
// meaning are the shared records, so the strip cannot drift from the badge
// and the stepper.
const PROPOSAL_PATH = PROJECT_STATUSES_IN_DISPLAY_ORDER.filter(
  (status) => status !== "archived"
).map((status) => ({
  status,
  label: PROJECT_STATUS_LABEL[status],
  note: PROJECT_STATUS_DESCRIPTION[status],
}));

function Home() {
  const { from } = Route.useSearch();
  const { signedIn } = Route.useLoaderData();
  const navigate = useNavigate({ from: "/" });

  return (
    <main>
      {from === "old-portal" && (
        <div className="page-wrap pt-6">
          <MovedPortalCard
            onDismiss={() =>
              void navigate({
                replace: true,
                resetScroll: false,
                search: (prev) => ({ ...prev, from: undefined }),
              })
            }
            signedIn={signedIn}
          />
        </div>
      )}
      <section className="page-wrap pt-16 pb-10 text-center md:pt-20 md:pb-12">
        <p className="island-kicker">{brand.institutionName}</p>
        <h1 className="display-title mt-4">{brand.programName}</h1>
        <p className="text-muted-foreground mx-auto mt-5 max-w-2xl text-lg">
          Propose a capstone project, follow it through staff review into the
          public catalog, and borrow the equipment your team needs.
        </p>
      </section>

      {/* The two destinations the header nav names, and nothing that looks
          pressable without being a link (#393). */}
      <section className="page-wrap pb-12 md:pb-16">
        <div className="grid gap-4 md:grid-cols-2 md:gap-6">
          <Panel icon={<BookOpen className="h-5 w-5" />} title="Projects">
            <p className="text-muted-foreground mt-4">
              Every published project, filterable by program, category and
              technology. Anyone can propose one: faculty, staff, students and
              industry partners submit the same way.
            </p>
            <div className="mt-auto flex flex-wrap items-center gap-3 pt-6">
              <Button asChild size="lg">
                <Link to="/projects">Browse the catalog</Link>
              </Button>
              {/* Signed out, /projects/new goes through sign-in and back. */}
              <Button asChild size="lg" variant="outline">
                <Link to="/projects/new">Propose a project</Link>
              </Button>
            </div>
          </Panel>
          <Panel icon={<Package className="h-5 w-5" />} title="Inventory">
            <p className="text-muted-foreground mt-4">
              Shared equipment for capstone teams. Put items on a borrow list,
              send the request, and pick them up once staff approve it.
            </p>
            <div className="mt-auto flex flex-wrap items-center gap-3 pt-6">
              <Button asChild size="lg">
                <Link to="/inventory">See what you can borrow</Link>
              </Button>
            </div>
          </Panel>
        </div>
      </section>

      <section className="page-wrap pb-24">
        <h2 className="island-kicker mb-5 md:mb-6">How a proposal moves</h2>
        <ol className="flex flex-col md:flex-row md:gap-4">
          {PROPOSAL_PATH.map((step, index) => (
            <li
              className="relative flex gap-3 pb-6 before:absolute before:top-9 before:bottom-0 before:left-[13px] before:w-px before:bg-[var(--line)] last:pb-0 last:before:hidden md:flex-1 md:flex-col md:gap-2 md:pb-0 md:before:hidden"
              key={step.status}
            >
              <div className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="bg-primary text-primary-foreground inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                >
                  {index + 1}
                </span>
                <span className="hidden h-px flex-1 bg-[var(--line)] md:block" />
              </div>
              <div className="pt-0.5 md:pt-0">
                <h3 className="text-[15px] leading-[22px] font-semibold">
                  {step.label}
                </h3>
                <p className="text-muted-foreground mt-1 text-sm md:pr-6">
                  {step.note}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}

function Panel({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="feature-card flex flex-col rounded-xl border border-[var(--line)] p-6 md:p-8">
      <div className="flex items-center gap-3">
        <div className="text-brand flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--brand-primary-tint)]">
          {icon}
        </div>
        <h2 className="text-2xl font-bold">{title}</h2>
      </div>
      {children}
    </div>
  );
}
