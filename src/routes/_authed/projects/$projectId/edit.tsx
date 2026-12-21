import {
  createFileRoute,
  Link,
  notFound,
  redirect,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { ProjectForm } from "#/components/project-form";
import { isUuid } from "#/lib/is-uuid";
import { pageTitle } from "#/lib/page-title";
import { clearProjectPageCache } from "#/lib/project-page-cache";
import { isOwedStaffEditEmail } from "#/lib/staff-edit-email";
import { getProject } from "#/server/projects-queries";

export const Route = createFileRoute("/_authed/projects/$projectId/edit")({
  head: () => ({ meta: [{ title: pageTitle("Edit Project") }] }),
  loader: async ({ params }) => {
    // 404 rather than the redirect below: a malformed id has no project detail
    // page to send the user to, so redirecting would just bounce them into the
    // same 500 one route over.
    if (!isUuid(params.projectId)) {
      throw notFound();
    }
    const data = await getProject({ data: { id: params.projectId } });
    if (!(data.project && data.canEdit)) {
      throw redirect({
        to: "/projects/$projectId",
        params: { projectId: params.projectId },
      });
    }
    // The form has no staff-only control since #322: the proposer and the
    // categories are set from the project page. `getProject` returns the
    // categories anyway (#726), and this route carries them unused.
    return data;
  },
  component: EditProject,
});

function EditProject() {
  const navigate = useNavigate();
  const router = useRouter();
  const { project, reruns, viewerIsStaff } = Route.useLoaderData();
  if (!project) {
    return null;
  }
  const projectId = project.id;
  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:p-8">
      <h1 className="text-2xl font-semibold">Edit project</h1>
      {/* A copy opens full of last time's text, so the page says what has to
          change before it is submitted (#489). */}
      {project.status === "draft" && reruns?.isCopy && (
        <p
          className="bg-secondary mt-4 rounded-md border px-3 py-2.5 text-sm"
          role="note"
        >
          This draft is a copy of last time's project. Update what the previous
          team finished and what is left before you submit it.
          {reruns.original && (
            <>
              {" "}
              <Link
                className="text-brand-dark underline"
                params={{ projectId: reruns.original.id }}
                // A new tab, so reading it does not drop what is typed here.
                target="_blank"
                to="/projects/$projectId"
              >
                Open the original project
              </Link>
              .
            </>
          )}
        </p>
      )}
      {/* The save has a side effect the proposer cannot see (#839), so the
          page says so, by the same rule the save applies. */}
      {isOwedStaffEditEmail(project.status, viewerIsStaff) && (
        <div
          className="mt-4 rounded-md border px-3 py-2.5 text-sm"
          role="note"
          style={{
            backgroundColor: "var(--status-warning-bg)",
            borderColor:
              "color-mix(in srgb, var(--status-warning) 35%, transparent)",
            color: "var(--status-warning)",
          }}
        >
          <p className="flex items-center gap-1.5 font-medium">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
            Saving updates an approved project
          </p>
          <p className="mt-1">
            Your changes take effect as soon as you save, and staff are emailed
            a summary of them.
          </p>
        </div>
      )}
      <div className="mt-6">
        <ProjectForm
          enableAiReview
          initial={{
            title: project.title,
            description: project.description ?? "",
            problemStatement: project.problemStatement ?? "",
            objectives: project.objectives ?? "",
            minQualifications: project.minQualifications ?? "",
            prefQualifications: project.prefQualifications ?? "",
            url: project.url ?? "",
            contactEmail: project.contactEmail ?? "",
            contactName: project.contactName ?? "",
            imageUrl: project.imageUrl ?? "",
            licenseRestrictions: project.licenseRestrictions ?? "",
            requiresNdaIp: project.requiresNdaIp,
            // Absent for a viewer who may not see it, but only staff and the
            // proposer reach this page, and both of those get the field.
            isSponsored: project.isSponsored ?? false,
            notes: project.notes ?? "",
            teamsSupported: project.teamsSupported ?? 1,
          }}
          onSaved={() => {
            toast.success("Project saved.");
            // A preload from before this save, say from the card on My
            // Projects, would otherwise be what the navigate shows.
            clearProjectPageCache(router, projectId);
            navigate({ to: "/projects/$projectId", params: { projectId } });
          }}
          projectId={projectId}
          showNotes
          submitLabel="Save"
        />
      </div>
    </div>
  );
}
