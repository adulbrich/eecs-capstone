import {
  createFileRoute,
  Link,
  notFound,
  useRouter,
} from "@tanstack/react-router";
import { BookmarkButton } from "#/components/bookmark-button";
import { CategoryChip } from "#/components/category-chip";
import { Markdown } from "#/components/markdown";
import { OwnerProjectActions } from "#/components/owner-project-actions";
import { ProjectBadges } from "#/components/project-badges";
import { ProjectPrivatePanel } from "#/components/project-private-panel";
import { SectionHeading } from "#/components/section-heading";
import { SimilarProjectsLayout } from "#/components/similar-projects";
import { StaffProjectPanel } from "#/components/staff-project-panel";
import { StatusBadge } from "#/components/status-badge";
import { TeamFullBadge } from "#/components/team-full-badge";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { isUuid } from "#/lib/is-uuid";
import { pageTitle } from "#/lib/page-title";
import { projectImageSrc } from "#/lib/project-image";
import { FIELD_HEADINGS } from "#/lib/project-review-fields";
import { projectUrlHref } from "#/lib/project-url";
import { programLabel } from "#/lib/project-visibility";
import { absoluteUrl } from "#/lib/site-url";
import { NOINDEX, socialDescription } from "#/lib/social-meta";
import { getProject } from "#/server/projects-queries";

type GetProjectResult = Awaited<ReturnType<typeof getProject>>;

// Explicit loader return type. On this route `useLoaderData()` / `head`'s
// loaderData resolve to `never` / `undefined` (an unconfirmed TanStack typing
// limitation; an explicit Promise<ProjectDetailData> return alone does not fix
// it, so we also cast at the use sites below). Runtime is unaffected.
interface ProjectDetailData {
  bookmarkCount: GetProjectResult["bookmarkCount"];
  canDuplicate: GetProjectResult["canDuplicate"];
  canEdit: GetProjectResult["canEdit"];
  history: GetProjectResult["history"];
  project: NonNullable<GetProjectResult["project"]>;
  projectCategories: GetProjectResult["categories"];
  proposerIsNew: GetProjectResult["proposerIsNew"];
  proposerPrompt: GetProjectResult["proposerPrompt"];
  reruns: GetProjectResult["reruns"];
  viewerIsOwner: GetProjectResult["viewerIsOwner"];
  viewerIsStaff: GetProjectResult["viewerIsStaff"];
}

export const Route = createFileRoute("/_public/projects/$projectId")({
  // A hover preload is reused by the click for five minutes instead of
  // fetched again (#762). Safe here because this page seeds no form from its
  // loader: the staff panel's sections load their own records (ADR-0062).
  // Five minutes is the default `preloadGcTime`, the longest window that fits
  // it; raise neither without measuring the calls again.
  preloadStaleTime: 300_000,
  head: ({ loaderData, params }) => {
    const project = (loaderData as ProjectDetailData | undefined)?.project;
    const title = project?.title ?? "Project";
    const description = socialDescription({
      description: project?.description,
      problemStatement: project?.problemStatement,
      socialSummary: project?.socialSummary,
    });
    return {
      links: [
        // The clean URL, so a link shared carrying filter or tracking params
        // unfurls as one page rather than as several.
        {
          rel: "canonical",
          href: absoluteUrl(`/projects/${params.projectId}`),
        },
      ],
      meta: [
        { title: pageTitle(title) },
        // Out of search results, in chat previews. The two are separate
        // levers: robots.txt bans the fetch, which would take the unfurl with
        // it, while this only tells an indexer not to list the page. Every
        // status, not just archived: a published project is no more wanted in
        // a search result than an old one (#498).
        NOINDEX,
        { name: "description", content: description },
        { property: "og:type", content: "article" },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        {
          property: "og:url",
          content: absoluteUrl(`/projects/${params.projectId}`),
        },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
      ],
    };
  },
  loader: async ({ params }): Promise<ProjectDetailData> => {
    // A param that cannot name a project is a 404. Without this the server
    // function's Zod `.uuid()` throws and the page 500s instead.
    if (!isUuid(params.projectId)) {
      throw notFound();
    }
    const data = await getProject({ data: { id: params.projectId } });
    if (!data.project) {
      throw notFound();
    }
    return {
      project: data.project,
      bookmarkCount: data.bookmarkCount,
      history: data.history,
      canDuplicate: data.canDuplicate,
      canEdit: data.canEdit,
      reruns: data.reruns,
      proposerIsNew: data.proposerIsNew,
      proposerPrompt: data.proposerPrompt,
      viewerIsStaff: data.viewerIsStaff,
      viewerIsOwner: data.viewerIsOwner,
      projectCategories: data.categories,
    };
  },
  component: ProjectDetail,
});

function ProjectDetail() {
  const router = useRouter();
  const {
    project,
    bookmarkCount,
    history,
    canDuplicate,
    canEdit,
    proposerIsNew,
    proposerPrompt,
    reruns,
    viewerIsStaff,
    viewerIsOwner,
    projectCategories,
    // TanStack's loaderData inference collapses to never/undefined on this
    // route (see ProjectDetailData above); the loader provably returns it.
  } = Route.useLoaderData() as unknown as ProjectDetailData;
  if (!project) {
    return null;
  }

  return (
    // The page wrapper, with the similar-projects list beside the text at
    // `xl` and floating below it (#614).
    <SimilarProjectsLayout projectId={project.id}>
      {/*
        One header block (#400, UI-CONVENTIONS "Detail page header"): the
        title with the actions right of it, then every badge in one row,
        then the chips, the owner actions, and the image. Edit renders
        twice, once in the title row from `md` and once full width above the
        image below it; a display-none link is out of the accessibility
        tree, so a role query still finds exactly one.
      */}
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-2xl font-semibold">{project.title}</h1>
        <div className="flex shrink-0 items-center gap-2">
          <BookmarkButton projectId={project.id} />
          {canEdit && (
            <EditLink
              className="hidden md:inline-flex"
              projectId={project.id}
            />
          )}
        </div>
      </div>
      <ProjectBadges
        bookmarkCount={bookmarkCount}
        className="mt-3"
        requiresNdaIp={project.requiresNdaIp}
        studentProposed={project.studentProposed}
        teamsSupported={project.teamsSupported}
      >
        <StatusBadge status={project.status} />
        {/*
          After the status, one badge per program in `course_id` order: a
          project with no programs renders nothing here rather than a
          placeholder, and a deleted program simply drops out, since the
          join row is `on delete cascade` (#462). The full label, unlike the
          card and the table, which show the course ids alone; watch the
          wrap at mobile width, where a third program pushes the
          accepting-applicants badge onto a second line. No link: the
          listing does take `?program=<uuid>`, but a way off the page does
          not belong three lines under the title.
        */}
        {project.programs.map((p) => (
          <Badge key={p.id} variant="outline">
            {programLabel(p)}
          </Badge>
        ))}
        <TeamFullBadge acceptingApplicants={project.acceptingApplicants} />
      </ProjectBadges>

      {projectCategories.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {projectCategories.map((c) => (
            <CategoryChip category={c} key={c.id} />
          ))}
        </div>
      )}

      {viewerIsOwner && !viewerIsStaff && (
        <OwnerProjectActions
          canDuplicate={canDuplicate}
          // History is oldest first, so the last changes-requested row is the
          // request the proposer is answering now.
          changeRequest={
            project.status === "changes_requested"
              ? ([...history]
                  .reverse()
                  .find((row) => row.newStatus === "changes_requested")
                  ?.comment ?? null)
              : null
          }
          copies={reruns?.copies ?? []}
          onChanged={() => router.invalidate()}
          project={{
            id: project.id,
            status: project.status,
          }}
          proposerPrompt={proposerPrompt}
        />
      )}

      {canEdit && (
        <EditLink className="mt-4 w-full md:hidden" projectId={project.id} />
      )}

      <div className="mt-4 overflow-hidden rounded-lg">
        <img
          alt=""
          className="aspect-[16/9] w-full object-cover"
          src={projectImageSrc(project.imageUrl)}
        />
      </div>

      <Section body={project.description} label={FIELD_HEADINGS.description} />
      <Section
        body={project.problemStatement}
        label={FIELD_HEADINGS.problemStatement}
      />
      <Section body={project.objectives} label={FIELD_HEADINGS.objectives} />
      <Section
        body={project.minQualifications}
        label={FIELD_HEADINGS.minQualifications}
      />
      <Section
        body={project.prefQualifications}
        label={FIELD_HEADINGS.prefQualifications}
      />
      <ContactSection email={project.contactEmail} name={project.contactName} />
      <AgreementSection
        body={project.licenseRestrictions}
        required={project.requiresNdaIp}
      />
      <UrlSection url={project.url} />

      {(viewerIsStaff || viewerIsOwner) && (
        <ProjectPrivatePanel
          canEdit={canEdit}
          history={history}
          // Keyed for the reason the staff panel below is: a comment typed on
          // one project must not be there to post on the next (#489). Prefixed
          // because the two are siblings: with one key for both, React would
          // keep this panel on the page beside the next project's.
          key={`private-${project.id}`}
          notes={project.notes}
          projectId={project.id}
          reruns={reruns}
          viewerIsOwner={viewerIsOwner}
          viewerIsStaff={viewerIsStaff}
        />
      )}

      {viewerIsStaff && (
        // Keyed so a navigation between two project pages remounts it: the
        // route component is reused across a param change (see QUIRKS), and
        // the panel holds the transition dialog's target and comment, which
        // would otherwise be posted onto the next project. The key protects
        // the dialog; the reads are protected by their Query keys, which name
        // the project, so a late answer for A lands in A's entry and never in
        // B's section (#767).
        <StaffProjectPanel
          canDuplicate={canDuplicate}
          copies={reruns?.copies ?? []}
          key={project.id}
          onChanged={() => router.invalidate()}
          project={{
            id: project.id,
            status: project.status,
            deletedAt: project.deletedAt,
          }}
          proposerIsNew={proposerIsNew}
          viewerIsOwner={viewerIsOwner}
        />
      )}
    </SimilarProjectsLayout>
  );
}

/**
 * The Edit link of the header, rendered twice by the page: in the title row
 * from `md` and full width above the image below it (#400). One component
 * so the label and the route cannot drift between the two.
 */
function EditLink({
  className,
  projectId,
}: {
  className: string;
  projectId: string;
}) {
  return (
    <Button asChild className={className} size="sm" variant="outline">
      <Link params={{ projectId }} to="/projects/$projectId/edit">
        Edit
      </Link>
    </Button>
  );
}

function Section({ label, body }: { label: string; body: string | null }) {
  if (!body) {
    return null;
  }
  return (
    <section className="mt-8">
      <SectionHeading>{label}</SectionHeading>
      <div className="mt-2">
        <Markdown>{body}</Markdown>
      </div>
    </section>
  );
}

/**
 * The flag renders, not just the prose. `requiresNdaIp` is the source of
 * truth and the restrictions text is optional, so keying this off the text
 * alone would leave a student reading nothing on a project that does require
 * an agreement.
 */
function AgreementSection({
  body,
  required,
}: {
  body: string | null;
  required: boolean;
}) {
  if (!required) {
    return null;
  }
  return (
    <section className="mt-8">
      <SectionHeading>{FIELD_HEADINGS.licenseRestrictions}</SectionHeading>
      <p className="mt-2">This project requires an NDA or IP agreement.</p>
      {body && (
        <div className="mt-2">
          <Markdown>{body}</Markdown>
        </div>
      )}
    </section>
  );
}

function ContactSection({
  name,
  email,
}: {
  name: string | null;
  email: string | null;
}) {
  if (!(name || email)) {
    return null;
  }
  return (
    <section className="mt-8">
      <SectionHeading>Contact</SectionHeading>
      <p className="mt-2">
        {name && <span>{name}</span>}
        {name && email && <span>: </span>}
        {email && (
          <a className="text-brand-dark underline" href={`mailto:${email}`}>
            {email}
          </a>
        )}
      </p>
    </section>
  );
}

function UrlSection({ url }: { url: string | null }) {
  if (!url) {
    return null;
  }
  const href = projectUrlHref(url);
  return (
    <section className="mt-8">
      <SectionHeading>URL</SectionHeading>
      <p className="mt-2 break-all whitespace-pre-line">
        {href ? (
          <a
            className="text-brand-dark underline"
            href={href}
            rel="noopener noreferrer"
            target="_blank"
          >
            {href}
          </a>
        ) : (
          url
        )}
      </p>
    </section>
  );
}
