import { Plus, RotateCw } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import type { CriterionScore, SubmissionStatus } from "#/lib/rubric-test";
import { rubricPassLabel } from "#/lib/rubric-test";
import { cn } from "#/lib/utils";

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
 * criterion, with the reviewer's comments, which replace the first pass's.
 * A changed score is badged, because a disagreement between the two passes is
 * the thing a rubric tester most wants to see.
 */
export function SubmissionCard({
  addable,
  fileName,
  onRetry,
  retryDisabled,
  rubric,
  status,
  gradedWithSet,
}: {
  /** The handler that adds an own-words comment to the set, where it may. */
  addable: (criterionId: string, text: string) => (() => void) | null;
  fileName: string;
  onRetry: () => void;
  /** While a run is going, so a retry never adds a fourth request. */
  retryDisabled: boolean;
  rubric: CanvasRubric;
  status: SubmissionStatus;
  /** Whether the run graded with canned comments. */
  gradedWithSet: boolean;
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
                Graded by {rubricPassLabel(first)}
                {reviewed && `, reviewed by ${rubricPassLabel(reviewed)}`}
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
            <Button
              disabled={retryDisabled}
              onClick={onRetry}
              size="sm"
              type="button"
              variant="outline"
            >
              <RotateCw aria-hidden="true" />
              {status.first ? "Retry review" : "Retry"}
            </Button>
          </div>
        )}
        {first && (
          <ScoreTable
            addable={addable}
            first={first.scores}
            gradedWithSet={gradedWithSet}
            reviewed={reviewed?.scores}
            rubric={rubric}
          />
        )}
      </section>
    </Card>
  );
}

/** Column headers read as labels, smaller and quieter than the scores. */
const HEAD = "text-muted-foreground h-auto py-1.5 text-xs";

function ScoreTable({
  addable,
  first,
  reviewed,
  rubric,
  gradedWithSet,
}: {
  addable: (criterionId: string, text: string) => (() => void) | null;
  first: CriterionScore[];
  reviewed: CriterionScore[] | undefined;
  rubric: CanvasRubric;
  gradedWithSet: boolean;
}) {
  return (
    <Table
      className="table-fixed"
      containerClassName="mt-3 md:max-h-none md:overflow-visible"
    >
      <colgroup>
        <col className="w-auto md:w-1/4" />
        <col className="w-16 md:w-20" />
        <col className="w-20 md:w-28" />
        <col className="hidden md:table-column" />
      </colgroup>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className={HEAD} scope="col">
            Criterion
          </TableHead>
          <TableHead className={HEAD} scope="col">
            First pass
          </TableHead>
          <TableHead className={HEAD} scope="col">
            Reviewed
          </TableHead>
          <TableHead className={cn(HEAD, "hidden md:table-cell")} scope="col">
            What is missing
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rubric.criteria.map((criterion, i) => {
          const firstScore = first[i];
          const reviewedScore = reviewed?.[i];
          // Picks and own words from one pass, as the CSV takes them.
          const shown = reviewedScore ?? firstScore;
          const comments = shown && (
            <Comments
              add={shown.comment ? addable(criterion.id, shown.comment) : null}
              gradedWithSet={gradedWithSet}
              score={shown}
            />
          );
          const changed =
            reviewedScore !== undefined &&
            reviewedScore.points !== firstScore?.points;
          return (
            <TableRow className="align-top" key={criterion.id}>
              <TableHead
                className="text-foreground h-auto py-2 align-top font-normal md:whitespace-normal"
                scope="row"
              >
                <span className="font-medium">{criterion.name}</span>
                <span className="text-muted-foreground">
                  {" "}
                  / {criterion.maxPoints}
                </span>
                {/* Below md the comment sits under its criterion, so a phone
                    reads three columns instead of four. */}
                <div className="text-muted-foreground mt-1 md:hidden">
                  {comments}
                </div>
              </TableHead>
              <TableCell className="align-top tabular-nums">
                {points(firstScore?.points)}
              </TableCell>
              <TableCell className="align-top tabular-nums">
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
              </TableCell>
              <TableCell className="hidden align-top md:table-cell md:whitespace-normal">
                {comments}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * A criterion's canned picks, each above where the submission shows it, then
 * the grader's own words. With a set, own words are labelled, since staff
 * have not reviewed them, and can join the set; a criterion with neither says
 * so rather than showing nothing.
 */
function Comments({
  add,
  score,
  gradedWithSet,
}: {
  add: (() => void) | null;
  score: CriterionScore;
  gradedWithSet: boolean;
}) {
  if (!gradedWithSet) {
    return score.comment;
  }
  if (score.canned.length === 0 && !score.comment) {
    return <span className="text-muted-foreground">No comment</span>;
  }
  return (
    <>
      {score.canned.length > 0 && (
        <ul className="space-y-1">
          {score.canned.map((pick) => (
            <li key={pick.comment}>
              {pick.comment}
              {/* Smaller as well as muted: below md the whole comment is
                  muted already. */}
              {pick.where && (
                <span className="text-muted-foreground block text-xs">
                  {pick.where}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {score.comment && (
        <p className={cn(score.canned.length > 0 && "mt-1")}>
          {score.comment}{" "}
          <Badge
            style={{
              backgroundColor: "var(--status-neutral-bg)",
              color: "var(--status-neutral)",
            }}
            variant="status"
          >
            Own words
          </Badge>
          {add && (
            <Button
              className="ml-1"
              onClick={add}
              size="xs"
              type="button"
              variant="ghost"
            >
              <Plus aria-hidden="true" />
              Add to comments
            </Button>
          )}
        </p>
      )}
    </>
  );
}
