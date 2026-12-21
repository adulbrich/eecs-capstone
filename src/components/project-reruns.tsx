import { Link } from "@tanstack/react-router";
import type { ProjectReruns, RerunProject } from "#/lib/project-reruns";
import { rerunDate } from "#/lib/project-reruns";
import { LocalTime } from "./local-time";
import { PanelSection } from "./panel";
import { StatusBadge } from "./status-badge";

/**
 * A project on the other end of a duplicate: its title as a link, then where
 * it stands, as a date for an original that ran and as a badge otherwise. A
 * soft delete is not a status, so it is said after either; only staff ever
 * see such a project here.
 */
export function RerunLink({
  project,
  ran = null,
}: {
  project: RerunProject;
  ran?: ReturnType<typeof rerunDate>;
}) {
  return (
    <>
      <Link
        className="text-brand-dark underline"
        params={{ projectId: project.id }}
        to="/projects/$projectId"
      >
        {project.title}
      </Link>
      {ran ? (
        <>
          , {ran.verb} <LocalTime dateOnly value={ran.value} />
        </>
      ) : (
        <>
          {" "}
          <StatusBadge status={project.status} />
        </>
      )}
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
  return (
    <PanelSection title="Reruns">
      <div className="space-y-1.5 text-sm">
        {original && (
          <p>
            Duplicated from{" "}
            <RerunLink project={original} ran={rerunDate(original)} />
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
