// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const generate = vi.fn();
vi.mock("#/server/rubric-test", () => ({
  generateCannedComments: (args: { data: FormData }) => generate(args.data),
}));

import { CannedCommentsEditor } from "#/components/rubric-test/canned-comments-editor";
import { RubricFileButton } from "#/components/rubric-test/rubric-file-button";
import type { CannedCommentMode, CannedDraft } from "#/lib/canned-comments";
import type { CanvasRubric } from "#/lib/canvas-rubric";

afterEach(() => {
  cleanup();
  generate.mockReset();
});

const RUBRIC: CanvasRubric = {
  name: "Lab 3",
  pointsPossible: 10,
  criteria: ["Introduction", "Method"].map((name, i) => ({
    id: `c${i + 1}`,
    name,
    description: "",
    useRange: false,
    maxPoints: 5,
    ratings: [{ name: "Full", description: "", points: 5 }],
  })),
};

const SAVED: CannedDraft = {
  accepted: true,
  comments: { c1: ["States no question.", "Names no inputs."] },
};

/** The editor with the page's state around it, so edits show. */
function Editor({
  initial,
  rubric = RUBRIC,
}: {
  initial: CannedDraft | null;
  rubric?: CanvasRubric;
}) {
  const [draft, setDraft] = useState(initial);
  const [mode, setMode] = useState<CannedCommentMode>("mixed");
  return (
    <CannedCommentsEditor
      draft={draft}
      grading={{ model: "openai.gpt-6.2-sol", effort: "medium" }}
      mode={mode}
      onChange={setDraft}
      onModeChange={setMode}
      rubric={rubric}
      rubricCsv="rubric csv"
    />
  );
}

/** A generation that answers only when the test says so. */
function heldGeneration(): (comments: unknown) => void {
  let answer: (comments: unknown) => void = () => undefined;
  generate.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    })
  );
  return (comments) => answer(comments);
}

const COMMENTS_FILE = new File(
  ["Criterion,Comment\r\nMethod,Gives no repetitions."],
  "c.csv",
  { type: "text/csv" }
);

describe("CannedCommentsEditor", () => {
  it("generates from the rubric alone, as a draft staff must accept", async () => {
    generate.mockResolvedValue({ c2: ["Gives no hardware model."] });
    render(<Editor initial={null} />);
    await userEvent.click(
      screen.getByRole("button", { name: /^Generate with /u })
    );
    const form: FormData = generate.mock.calls[0]?.[0];
    expect([...form.keys()].sort()).toEqual([
      "effort",
      "model",
      "rubric",
      "rubricName",
    ]);
    expect(await screen.findByText("Draft, not used yet")).toBeVisible();
    expect(screen.getByLabelText("Method, comment 1")).toHaveValue(
      "Gives no hardware model."
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Use these comments" })
    );
    expect(screen.queryByText("Draft, not used yet")).toBeNull();
    expect(screen.getByText(/^Used when you grade\./u)).toBeVisible();
  });

  it("asks before generating over comments staff have", async () => {
    generate.mockResolvedValue({ c2: ["Gives no hardware model."] });
    render(<Editor initial={SAVED} />);
    await userEvent.click(
      screen.getByRole("button", { name: /^Generate with /u })
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("This replaces your 2 canned comments.");
    expect(generate).not.toHaveBeenCalled();

    await userEvent.click(
      within(dialog).getByRole("button", { name: "Generate comments" })
    );
    expect(await screen.findByText("Draft, not used yet")).toBeVisible();
    expect(screen.queryByLabelText("Introduction, comment 1")).toBeNull();
  });

  it("asks before importing over comments staff have", async () => {
    render(<Editor initial={SAVED} />);
    await userEvent.click(screen.getByRole("button", { name: "Import CSV" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "This replaces your 2 canned comments."
    );
  });

  it("loads a comments file as a draft", async () => {
    render(<Editor initial={null} />);
    await userEvent.upload(
      screen.getByLabelText("Canned comments CSV file"),
      COMMENTS_FILE
    );
    expect(await screen.findByText("Draft, not used yet")).toBeVisible();
    expect(screen.getByLabelText("Method, comment 1")).toHaveValue(
      "Gives no repetitions."
    );
  });

  it("keeps comments imported while a set was being written", async () => {
    const answer = heldGeneration();
    render(<Editor initial={null} />);
    await userEvent.click(
      screen.getByRole("button", { name: /^Generate with /u })
    );
    await userEvent.upload(
      screen.getByLabelText("Canned comments CSV file"),
      COMMENTS_FILE
    );
    await screen.findByText("Draft, not used yet");

    answer({ c2: ["Gives no hardware model."] });
    expect(await screen.findByText(/so they were not used\./u)).toBeVisible();
    expect(screen.getByLabelText("Method, comment 1")).toHaveValue(
      "Gives no repetitions."
    );
  });

  it("drops a set written for a rubric no longer chosen", async () => {
    const answer = heldGeneration();
    const { rerender } = render(<Editor initial={null} />);
    await userEvent.click(
      screen.getByRole("button", { name: /^Generate with /u })
    );
    // Another file with a rubric of the same name: its ids may not match.
    rerender(<Editor initial={null} rubric={{ ...RUBRIC }} />);

    answer({ c2: ["Gives no hardware model."] });
    expect(await screen.findByText(/so they were not used\./u)).toBeVisible();
    expect(screen.queryByText("Draft, not used yet")).toBeNull();
  });

  it("shows a refused file's error over an earlier failed Generate", async () => {
    generate.mockRejectedValue(new Error("The model did not answer."));
    render(<Editor initial={null} />);
    await userEvent.click(
      screen.getByRole("button", { name: /^Generate with /u })
    );
    expect(await screen.findByText("The model did not answer.")).toBeVisible();

    await userEvent.upload(
      screen.getByLabelText("Canned comments CSV file"),
      new File(["Criterion,Comment\r\nConclusion,A."], "c.csv", {
        type: "text/csv",
      })
    );
    expect(
      await screen.findByText('"Conclusion" is not a criterion of "Lab 3".')
    ).toBeVisible();
    expect(screen.queryByText("The model did not answer.")).toBeNull();
  });

  it("clears a refused file's error once a set is generated", async () => {
    generate.mockResolvedValue({ c2: ["Gives no hardware model."] });
    render(<Editor initial={null} />);
    await userEvent.upload(
      screen.getByLabelText("Canned comments CSV file"),
      new File(["Criterion,Comment\r\nConclusion,A."], "c.csv", {
        type: "text/csv",
      })
    );
    await screen.findByText(/is not a criterion of/u);

    await userEvent.click(
      screen.getByRole("button", { name: /^Generate with /u })
    );
    await screen.findByText("Draft, not used yet");
    expect(screen.queryByText(/is not a criterion of/u)).toBeNull();
  });

  it("keeps a hand edit to an accepted set accepted", async () => {
    render(<Editor initial={SAVED} />);
    await userEvent.type(
      screen.getByLabelText("Introduction, comment 2"),
      " Or sizes."
    );
    expect(screen.queryByText("Draft, not used yet")).toBeNull();
  });
});

describe("RubricFileButton", () => {
  it("opens the picker at once with no comments to lose", async () => {
    const onOpen = vi.fn();
    render(
      <RubricFileButton fileName="a.csv" onOpen={onOpen} savedComments={0} />
    );
    await userEvent.click(screen.getByRole("button", { name: "a.csv" }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("asks before another file discards comments", async () => {
    const onOpen = vi.fn();
    render(
      <RubricFileButton fileName="a.csv" onOpen={onOpen} savedComments={3} />
    );
    await userEvent.click(screen.getByRole("button", { name: "a.csv" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("discards your 3 canned comments");
    expect(onOpen).not.toHaveBeenCalled();

    await userEvent.click(
      within(dialog).getByRole("button", { name: "Choose another rubric" })
    );
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
