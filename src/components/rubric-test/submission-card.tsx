import { RotateCw } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import type { CriterionScore, SubmissionStatus } from "#/lib/rubric-test";
import { rubricTestModelLabel } from "#/lib/rubric-test";

const PHASE_LABEL: Record<SubmissionStatus["phase"], string> = {
  queued: "Queued",
  grading: "Grading...",
  reviewing: "Reviewing...",
  done: "Reviewed",
  failed: "Failed",
};

const PHASE_STYLE: Record<SubmissionStatus["phase"], React.CSSProperties> = {
  queued: {
    backgroundColor: "var(--status-neutral-bg)",
    color: "var(--status-neutral)",
  },
  grading: {
    backgroundColor: "var(--status-info-bg)",
    color: "var(--status-info)",
  },
  reviewing: {
    backgroundColor: "var(--status-info-bg)",
    color: "var(--status-info)",
  },
  done: {
    backgroundColor: "var(--status-success-bg)",
    color: "var(--status-success)",
  },
  failed: {
    backgroundColor: "var(--status-error-bg)",
    color: "var(--status-error)",
  },
};

function points(value: number | undefined): string {
  return value === undefined ? "-" : String(value);
}

function Totals({
  rubric,
  status,
}: {
  rubric: CanvasRubric;
  status: SubmissionStatus;
}) {
  if (status.phase === "done") {
    return (
      <p className="text-sm">
        <span className="font-semibold tabular-nums">
          {status.reviewed.total} / {rubric.pointsPossible}
        </span>
        {status.reviewed.total !== status.first.total && (
          <span className="text-muted-foreground ml-2 tabular-nums">
            first pass {status.first.total}
          </span>
        )}
      </p>
    );
  }
  if ("first" in status && status.first) {
    return (
      <p className="text-muted-foreground text-sm tabular-nums">
        First pass {status.first.total} / {rubric.pointsPossible}
      </p>
    );
  }
  return null;
}

/**
 * One PDF's result: the reviewed score beside the first pass's for every
 * criterion, with the reviewer's comment, which replaces the first pass's.
 * A changed score is badged, because a disagreement between the two passes is
 * the thing a rubric tester most wants to see.
 */
export function SubmissionCard({
  fileName,
  onRetry,
  rubric,
  status,
}: {
  fileName: string;
  onRetry: () => void;
  rubric: CanvasRubric;
  status: SubmissionStatus;
}) {
  const first = "first" in status ? status.first : undefined;
  const reviewed = status.phase === "done" ? status.reviewed : undefined;
  return (
    <Card asChild className="p-4">
      <section aria-label={fileName}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">{fileName}</h2>
            {first && (
              <p className="text-muted-foreground text-xs">
                Graded by {rubricTestModelLabel(first.model)}
                {reviewed &&
                  `, reviewed by ${rubricTestModelLabel(reviewed.model)}`}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Totals rubric={rubric} status={status} />
            <Badge style={PHASE_STYLE[status.phase]} variant="status">
              {PHASE_LABEL[status.phase]}
            </Badge>
          </div>
        </div>
        {status.phase === "failed" && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p
              className="text-sm"
              role="alert"
              style={{ color: "var(--status-error)" }}
            >
              {status.error}
              {status.first && " The first pass is shown unreviewed."}
            </p>
            <Button onClick={onRetry} size="sm" type="button" variant="outline">
              <RotateCw aria-hidden="true" />
              {status.first ? "Retry review" : "Retry"}
            </Button>
          </div>
        )}
        {first && (
          <ScoreTable
            first={first.scores}
            reviewed={reviewed?.scores}
            rubric={rubric}
          />
        )}
      </section>
    </Card>
  );
}

function ScoreTable({
  first,
  reviewed,
  rubric,
}: {
  first: CriterionScore[];
  reviewed: CriterionScore[] | undefined;
  rubric: CanvasRubric;
}) {
  return (
    <table className="mt-3 w-full table-fixed border-collapse text-sm">
      <colgroup>
        <col className="w-auto md:w-1/4" />
        <col className="w-16 md:w-20" />
        <col className="w-20 md:w-28" />
        <col className="hidden md:table-column" />
      </colgroup>
      <thead>
        <tr className="text-muted-foreground text-left text-xs">
          <th className="py-1.5 pr-2 font-medium" scope="col">
            Criterion
          </th>
          <th className="px-2 py-1.5 font-medium" scope="col">
            First pass
          </th>
          <th className="px-2 py-1.5 font-medium" scope="col">
            Reviewed
          </th>
          <th
            className="hidden py-1.5 pl-2 font-medium md:table-cell"
            scope="col"
          >
            What is missing
          </th>
        </tr>
      </thead>
      <tbody>
        {rubric.criteria.map((criterion, i) => {
          const firstScore = first[i];
          const reviewedScore = reviewed?.[i];
          const comment = reviewedScore?.comment ?? firstScore?.comment;
          const changed =
            reviewedScore !== undefined &&
            reviewedScore.points !== firstScore?.points;
          return (
            <tr className="border-t align-top" key={criterion.id}>
              <th className="py-2 pr-2 text-left font-normal" scope="row">
                <span className="font-medium">{criterion.name}</span>
                <span className="text-muted-foreground">
                  {" "}
                  / {criterion.maxPoints}
                </span>
                {/* Below md the comment sits under its criterion, so a phone
                    reads three columns instead of four. */}
                <span className="text-muted-foreground mt-1 block md:hidden">
                  {comment}
                </span>
              </th>
              <td className="px-2 py-2 tabular-nums">
                {points(firstScore?.points)}
              </td>
              <td className="px-2 py-2 tabular-nums">
                {points(reviewedScore?.points)}
                {changed && (
                  <Badge
                    className="ml-1"
                    style={{
                      backgroundColor: "var(--status-warning-bg)",
                      color: "var(--status-warning)",
                    }}
                    variant="status"
                  >
                    Changed
                  </Badge>
                )}
              </td>
              <td className="hidden py-2 pl-2 md:table-cell">{comment}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
