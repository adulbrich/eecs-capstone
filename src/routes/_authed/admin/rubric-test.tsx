import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Download,
  FileText,
  RotateCw,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { ExportCsvButton } from "#/components/export-csv-button";
import { useFilePicker } from "#/components/placement/file-picker-button";
import { CannedCommentsEditor } from "#/components/rubric-test/canned-comments-editor";
import { PassPicker } from "#/components/rubric-test/pass-picker";
import { RubricFileButton } from "#/components/rubric-test/rubric-file-button";
import { SubmissionCard } from "#/components/rubric-test/submission-card";
import { useCannedDrafts } from "#/components/rubric-test/use-canned-drafts";
import { useRubricTestRun } from "#/components/rubric-test/use-rubric-test-run";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "#/components/ui/breadcrumb";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field";
import { Label } from "#/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select";
import { requireStaff } from "#/lib/access-denied";
import { cannedCommentsToSend } from "#/lib/canned-comments";
import type { CanvasRubric } from "#/lib/canvas-rubric";
import {
  CANVAS_RUBRIC_TEMPLATE,
  parseCanvasRubricCsv,
} from "#/lib/canvas-rubric";
import { errorMessage } from "#/lib/error-message";
import { pageTitle } from "#/lib/page-title";
import { downloadText } from "#/lib/placement/download";
import type { RubricPassChoice } from "#/lib/rubric-test";
import {
  MAX_RUBRIC_FILE_BYTES,
  MAX_SUBMISSION_BYTES,
  MAX_SUBMISSIONS,
  RECOMMENDED_GRADING,
  RECOMMENDED_REVIEW,
  rubricPassLabel,
  rubricTestCsv,
} from "#/lib/rubric-test";

export const Route = createFileRoute("/_authed/admin/rubric-test")({
  head: () => ({ meta: [{ title: pageTitle("Rubric test") }] }),
  beforeLoad: ({ context }) => {
    requireStaff(context.user);
  },
  component: RubricTestPage,
});

interface LoadedRubricFile {
  csv: string;
  fileName: string;
  rubrics: CanvasRubric[];
}

interface PickedFile {
  file: File;
  id: string;
}

const MAX_SUBMISSION_MB = MAX_SUBMISSION_BYTES / 1024 / 1024;

function RubricTestPage() {
  const [rubricFile, setRubricFile] = useState<LoadedRubricFile | null>(null);
  const [rubricError, setRubricError] = useState<string | null>(null);
  const [rubricName, setRubricName] = useState<string | null>(null);
  const [grading, setGrading] = useState<RubricPassChoice>(RECOMMENDED_GRADING);
  const [review, setReview] = useState<RubricPassChoice>(RECOMMENDED_REVIEW);
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const canned = useCannedDrafts(rubricName);
  const { failedCount, retry, retryFailed, run, running, start } =
    useRubricTestRun();
  const pdfInput = useRef<HTMLInputElement>(null);
  const rubricSelectId = useId();

  const rubricPicker = useFilePicker({
    accept: ".csv,text/csv",
    inputLabel: "Rubric CSV file",
    onText: (text, fileName) => {
      setRubricError(null);
      if (new TextEncoder().encode(text).byteLength > MAX_RUBRIC_FILE_BYTES) {
        setRubricError(`${fileName} is too large for a rubric export.`);
        setRubricFile(null);
        setRubricName(null);
        return;
      }
      try {
        const rubrics = parseCanvasRubricCsv(text);
        setRubricFile({ csv: text, fileName, rubrics });
        // Comment ids are positions in a rubric, so a set never carries over
        // to another file's; the button asked before this pick.
        canned.clear();
        setRubricName(rubrics[0]?.name ?? null);
      } catch (error) {
        setRubricError(errorMessage(error, `Could not read ${fileName}.`));
        setRubricFile(null);
        setRubricName(null);
      }
    },
  });

  const rubric =
    rubricFile?.rubrics.find((candidate) => candidate.name === rubricName) ??
    null;
  // Own words join the set only from a run graded with one, on the rubric
  // still chosen, whose ids that set's comments are.
  const canAdd = Boolean(run?.config.canned) && run?.config.rubric === rubric;
  const addable = (criterionId: string, text: string) =>
    canAdd ? canned.adder(criterionId, text) : null;

  function addFiles(picked: FileList | null) {
    const skipped: string[] = [];
    const accepted: PickedFile[] = [];
    for (const file of picked ?? []) {
      if (file.size > MAX_SUBMISSION_BYTES) {
        skipped.push(`${file.name} is over ${MAX_SUBMISSION_MB} MB`);
      } else if (
        file.type !== "application/pdf" &&
        !file.name.toLowerCase().endsWith(".pdf")
      ) {
        skipped.push(`${file.name} is not a PDF`);
      } else {
        accepted.push({ file, id: crypto.randomUUID() });
      }
    }
    const room = MAX_SUBMISSIONS - files.length;
    if (accepted.length > room) {
      skipped.push(
        `${accepted.length - room} more than the ${MAX_SUBMISSIONS} PDFs one run takes`
      );
    }
    setFiles([...files, ...accepted.slice(0, Math.max(room, 0))]);
    setFileNotice(skipped.length ? `Left out: ${skipped.join("; ")}.` : null);
  }

  function grade() {
    if (!(rubricFile && rubric)) {
      setStartError("Choose a rubric file first.");
      return;
    }
    if (files.length === 0) {
      setStartError("Add at least one PDF.");
      return;
    }
    const sending = cannedCommentsToSend(rubric, canned.draft, canned.mode);
    if ("error" in sending) {
      setStartError(sending.error);
      return;
    }
    setStartError(null);
    start(
      {
        canned: sending.set,
        grading,
        review,
        rubric,
        rubricCsv: rubricFile.csv,
      },
      files.map((picked) => picked.file)
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 md:px-8">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link to="/admin">Admin</Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>Rubric test</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <h1 className="mt-2 text-2xl font-semibold">Rubric test</h1>
      <p className="text-muted-foreground mt-1 max-w-prose text-sm">
        Grade sample PDFs against a Canvas rubric to see how it scores them.
        Each PDF is graded by one model, then a second model rereads it and
        checks every score. Results are not saved: they are gone when you leave
        this page, so export them to keep a copy.
      </p>

      <Card className="mt-4 space-y-4 p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <p className="mb-1.5 text-sm font-medium">Rubric</p>
            <RubricFileButton
              fileName={rubricFile?.fileName}
              onOpen={rubricPicker.open}
              savedComments={canned.savedCount}
            />
            {rubricPicker.input}
          </div>
          <Button
            onClick={() =>
              downloadText(
                "rubric-template.csv",
                CANVAS_RUBRIC_TEMPLATE,
                "text/csv"
              )
            }
            size="sm"
            type="button"
            variant="ghost"
          >
            <Download aria-hidden="true" />
            Download template
          </Button>
          {rubricFile && rubricFile.rubrics.length > 1 && (
            <div className="min-w-56">
              <Label className="mb-1.5" htmlFor={rubricSelectId}>
                Rubric in file
              </Label>
              <Select onValueChange={setRubricName} value={rubricName ?? ""}>
                <SelectTrigger className="w-full" id={rubricSelectId}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {rubricFile.rubrics.map((candidate) => (
                    <SelectItem key={candidate.name} value={candidate.name}>
                      {candidate.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        <p className="text-muted-foreground -mt-2 max-w-prose text-xs">
          Export the rubric from the course's Rubrics page in Canvas with
          Download CSV, or fill in the template: one row per criterion, with a
          name, description and points for each rating.
        </p>
        <FieldError message={rubricError ?? rubricPicker.error} />
        {rubric && (
          <p className="text-muted-foreground text-sm">
            {rubric.name}: {rubric.criteria.length}{" "}
            {rubric.criteria.length === 1 ? "criterion" : "criteria"},{" "}
            {rubric.pointsPossible} points.
          </p>
        )}

        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <PassPicker
            name="Grading"
            onChange={setGrading}
            recommended={RECOMMENDED_GRADING}
            value={grading}
          />
          <PassPicker
            name="Review"
            onChange={setReview}
            recommended={RECOMMENDED_REVIEW}
            value={review}
          />
        </div>
        <p className="text-muted-foreground -mt-2 text-xs">
          Higher effort reads more closely, takes longer and costs more. Each
          pass must finish within 30 seconds, so no effort above medium is
          offered: high ran past that on staff's sample PDFs.
        </p>

        {rubricFile && rubric && (
          <CannedCommentsEditor
            draft={canned.draft}
            grading={grading}
            mode={canned.mode}
            onChange={canned.setDraft}
            onModeChange={canned.setMode}
            rubric={rubric}
            rubricCsv={rubricFile.csv}
          />
        )}

        <div>
          <p className="mb-1.5 text-sm font-medium">Submissions</p>
          {/* The PDFs go to a third-party model and FERPA protects student
              records, so the page warns against them before anything is
              uploaded. */}
          <div
            className="mb-3 rounded-md border px-3 py-2.5 text-sm"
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
              No personally identifiable information
            </p>
            <p className="mt-1">
              FERPA protects student records, so these PDFs must not contain
              any. Upload samples you wrote, with no student names, ID numbers,
              email addresses, grades or other details that identify a student.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => pdfInput.current?.click()}
              size="sm"
              type="button"
              variant="outline"
            >
              <Upload aria-hidden="true" />
              Add PDFs
            </Button>
            {files.length > 0 && (
              <Button
                onClick={() => {
                  setFiles([]);
                  setFileNotice(null);
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Trash2 aria-hidden="true" />
                Remove all PDFs
              </Button>
            )}
          </div>
          <input
            accept="application/pdf,.pdf"
            aria-label="Submission PDFs"
            className="hidden"
            multiple
            onChange={(event) => {
              addFiles(event.target.files);
              event.target.value = "";
            }}
            ref={pdfInput}
            type="file"
          />
          {fileNotice && (
            <p
              className="mt-1.5 text-sm"
              role="status"
              style={{ color: "var(--status-warning)" }}
            >
              {fileNotice}
            </p>
          )}
          {files.length > 0 && (
            <ul className="mt-2 divide-y rounded-md border text-sm">
              {files.map(({ file, id }) => (
                <li className="flex items-center gap-2 px-3 py-1.5" key={id}>
                  <FileText
                    aria-hidden="true"
                    className="text-muted-foreground h-4 w-4 shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  <Button
                    aria-label={`Remove ${file.name}`}
                    onClick={() =>
                      setFiles(files.filter((other) => other.id !== id))
                    }
                    size="icon"
                    type="button"
                    variant="ghost"
                  >
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-muted-foreground mt-1.5 text-xs">
            Up to {MAX_SUBMISSIONS} PDFs of {MAX_SUBMISSION_MB} MB each. Every
            PDF is two paid Bedrock calls.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <FieldError message={startError} />
          {failedCount > 0 && !running && (
            <Button onClick={retryFailed} type="button" variant="outline">
              <RotateCw aria-hidden="true" />
              Retry {failedCount} failed
            </Button>
          )}
          <Button disabled={running} onClick={grade} type="button">
            {running
              ? "Grading..."
              : `Grade ${files.length || ""} ${files.length === 1 ? "PDF" : "PDFs"}`}
          </Button>
        </div>
      </Card>

      {run && (
        <div className="mt-6 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="text-muted-foreground min-w-0 flex-1 basis-64 text-sm">
              {run.config.rubric.name}, graded by{" "}
              {rubricPassLabel(run.config.grading)}, reviewed by{" "}
              {rubricPassLabel(run.config.review)}. The CSV leaves out the
              comment on a criterion that earns full marks.
            </p>
            <ExportCsvButton
              filename="rubric-test"
              load={() =>
                Promise.resolve(
                  rubricTestCsv(
                    run.config.rubric,
                    run.items.map((item) => ({
                      fileName: item.file.name,
                      status: item.status,
                    })),
                    run.config.canned !== null
                  )
                )
              }
            />
          </div>
          {run.items.map((item) => (
            <SubmissionCard
              addable={addable}
              fileName={item.file.name}
              gradedWithSet={run.config.canned !== null}
              key={item.id}
              onRetry={() => retry(item)}
              retryDisabled={running}
              rubric={run.config.rubric}
              status={item.status}
            />
          ))}
        </div>
      )}
    </div>
  );
}
