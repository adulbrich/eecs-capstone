import { Link } from "@tanstack/react-router";
import type { ProjectReruns, RerunProject } from "#/lib/project-reruns";
import { rerunDate } from "#/lib/project-reruns";
import { LocalTime } from "./local-time";
import { PanelSection } from "./panel";
import { StatusBadge } from "./status-badge";

/**
 * A project on the other end of a duplicate: its title as a link, and its
 * status. A soft delete is not a status, so it is said beside one; only staff
 * ever see such a project here.
 */
export function RerunLink({ project }: { project: RerunProject }) {
  return (
    <>
      <Link
        className="text-brand-dark underline"
        params={{ projectId: project.id }}
        to="/projects/$projectId"
      >
        {project.title}
      </Link>{" "}
      <StatusBadge status={project.status} />
      {project.softDeleted && (
        <span className="text-muted-foreground text-xs"> Soft-deleted</span>
      )}
    </>
  );
}

/**
 * The "Reruns" section of the private panel (#489): what this project was
 * duplicated from, and what was duplicated from it. Renders nothing for a
 * project with neither.
 */
export function ProjectRerunsSection({
  reruns,
}: {
  reruns: ProjectReruns | null;
}) {
  if (!(reruns && (reruns.original || reruns.copies.length > 0))) {
    return null;
  }
  const { copies, original } = reruns;
  const ran = original && rerunDate(original);
  return (
    <PanelSection title="Reruns">
      <div className="space-y-1.5 text-sm">
        {original && (
          <p>
            Duplicated from <RerunLink project={original} />
            {ran && (
              <>
                , {ran.verb} <LocalTime dateOnly value={ran.value} />
              </>
            )}
          </p>
        )}
        {copies.map((copy) => (
          <p key={copy.id}>
            Duplicated as <RerunLink project={copy} />
          </p>
        ))}
      </div>
    </PanelSection>
  );
}
