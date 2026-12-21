// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("#/server/projects", () => ({
  duplicateProject: vi.fn(),
  hardDeleteProject: vi.fn(),
  returnToDraft: vi.fn(),
  submitProject: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params: _params,
    to,
    ...rest
  }: {
    children: React.ReactNode;
    params?: unknown;
    to: string;
  } & Record<string, unknown>) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({
    clearCache: vi.fn(),
    latestLocation: { pathname: "/projects/p" },
    navigate: vi.fn(),
  }),
}));

import type { ProposerPrompt } from "#/components/owner-project-actions";
import { OwnerProjectActions } from "#/components/owner-project-actions";
import { submitProject } from "#/server/projects";

// Radix Select and Dialog read a few DOM APIs jsdom omits. Same stub set as
// admin-user-email-skip.test.tsx.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.mocked(submitProject).mockReset();
});

const ID = "00000000-0000-0000-0000-000000000001";

function renderBlock(
  status: string,
  changeRequest: string | null = null,
  onChanged: () => Promise<void> = () => Promise.resolve(),
  proposerPrompt: ProposerPrompt | null = null,
  canDuplicate = false
) {
  return render(
    <OwnerProjectActions
      canDuplicate={canDuplicate}
      changeRequest={changeRequest}
      copies={[]}
      onChanged={onChanged}
      project={{ id: ID, status }}
      proposerPrompt={proposerPrompt}
    />
  );
}

const FIRST_SUBMIT: ProposerPrompt = {
  asksReferral: true,
  meetingAddress: null,
};

describe("OwnerProjectActions", () => {
  it("shows the staff note, an edit link and the resubmit button when sent back", () => {
    renderBlock("changes_requested", "Tighten the problem statement.");
    expect(screen.getByText("Staff asked for changes")).toBeDefined();
    expect(screen.getByText("Tighten the problem statement.")).toBeDefined();
    expect(screen.getByRole("link", { name: "Edit project" })).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Resubmit for review" })
    ).toBeDefined();
  });

  it("says when no note was left rather than showing an empty request", () => {
    renderBlock("changes_requested", null);
    expect(screen.getByText(/No note was left/u)).toBeDefined();
  });

  it("offers submit and delete on a draft, with no staff note", () => {
    renderBlock("draft");
    expect(
      screen.getByRole("button", { name: "Submit for review" })
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Delete draft" })).toBeDefined();
    expect(screen.queryByText("Staff asked for changes")).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit project" })).toBeNull();
  });

  it("renders nothing for a status with no owner action", () => {
    const { container } = renderBlock("approved");
    expect(container.firstChild).toBeNull();
  });

  // The box used to be empty on these two, which left the proposer of an
  // archived project with no way to run it again (#489).
  it.each(["published", "archived"])(
    "offers the duplicate, and nothing else, on a project that is %s",
    (status) => {
      renderBlock(status, null, undefined, null, true);
      expect(
        screen.getByText(/To run this project again, duplicate it/u)
      ).toBeDefined();
      expect(
        screen.getAllByRole("button").map((button) => button.textContent)
      ).toEqual(["Duplicate as draft"]);
    }
  );

  it("offers the proposer no email box: nobody is told", () => {
    renderBlock("archived", null, undefined, null, true);
    fireEvent.click(screen.getByRole("button", { name: "Duplicate as draft" }));
    expect(
      screen.getByRole("dialog", { name: "Duplicate as a new draft?" })
    ).toBeDefined();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  // The refresh is what the button is about to be re-enabled over, so the
  // busy window has to cover it and not just the write (#421). A prop typed
  // `() => void` is what used to make this untestable: the promise was
  // discarded at the boundary, so there was nothing to hold the window open.
  it("keeps the button disabled until the refresh resolves", async () => {
    let releaseRefresh = () => {
      // replaced below, before anything awaits the promise
    };
    const refreshed = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const onChanged = vi.fn(() => refreshed);
    renderBlock("draft", null, onChanged);

    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Submit for review",
    });
    fireEvent.click(button);

    // The write has landed and the refresh has started but not resolved,
    // which is exactly the moment the reader could have clicked a live
    // control over a stale row.
    await waitFor(() => expect(submitProject).toHaveBeenCalled());
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(button.disabled).toBe(true);

    releaseRefresh();
    await waitFor(() => expect(button.disabled).toBe(false));
  });
});

describe("OwnerProjectActions, a new proposer's first submit (#783)", () => {
  function submitDialog() {
    return within(screen.getByRole("dialog", { name: "Submit for review?" }));
  }

  it("asks before submitting, and sends no answer as nulls", async () => {
    vi.mocked(submitProject).mockResolvedValue({} as never);
    renderBlock("draft", null, () => Promise.resolve(), FIRST_SUBMIT);

    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    const dialog = submitDialog();
    expect(submitProject).not.toHaveBeenCalled();
    expect(
      dialog.getByText(
        "Staff review it next. If you are a new project partner, we may contact you to set up a short meeting."
      )
    ).toBeTruthy();
    expect(dialog.getByText("Only visible to staff.")).toBeTruthy();
    // The line appears only once an answer is chosen.
    expect(dialog.queryByLabelText("Who or where? (optional)")).toBeNull();

    fireEvent.click(dialog.getByRole("button", { name: "Submit for review" }));
    await waitFor(() =>
      expect(submitProject).toHaveBeenCalledWith({
        data: { id: ID, referral: { detail: null, source: null } },
      })
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("sends the chosen answer and its detail, and clearing the answer clears the detail", async () => {
    vi.mocked(submitProject).mockResolvedValue({} as never);
    renderBlock("draft", null, () => Promise.resolve(), FIRST_SUBMIT);
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));

    function choose(name: string) {
      fireEvent.keyDown(
        screen.getByRole("combobox", {
          name: "How did you hear about EECS Capstone?",
        }),
        { key: "ArrowDown" }
      );
      fireEvent.click(screen.getByRole("option", { name }));
    }

    choose("An event");
    fireEvent.change(screen.getByLabelText("Who or where? (optional)"), {
      target: { value: "  Career fair  " },
    });
    choose("No answer");
    expect(screen.queryByLabelText("Who or where? (optional)")).toBeNull();
    choose("An event");
    expect(
      (screen.getByLabelText("Who or where? (optional)") as HTMLInputElement)
        .value
    ).toBe("");
    fireEvent.change(screen.getByLabelText("Who or where? (optional)"), {
      target: { value: "  Career fair  " },
    });

    fireEvent.click(
      submitDialog().getByRole("button", { name: "Submit for review" })
    );
    await waitFor(() =>
      expect(submitProject).toHaveBeenCalledWith({
        data: { id: ID, referral: { detail: "Career fair", source: "event" } },
      })
    );
  });

  it("keeps a failed submit's error inside the open dialog", async () => {
    vi.mocked(submitProject).mockRejectedValue(new Error("Server said no"));
    renderBlock("draft", null, () => Promise.resolve(), FIRST_SUBMIT);
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    fireEvent.click(
      submitDialog().getByRole("button", { name: "Submit for review" })
    );
    await waitFor(() =>
      expect(submitDialog().getByText("Server said no")).toBeTruthy()
    );
  });

  it("submits at once when the page says not to ask", async () => {
    vi.mocked(submitProject).mockResolvedValue({} as never);
    renderBlock("draft", null, () => Promise.resolve(), {
      asksReferral: false,
      meetingAddress: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(submitProject).toHaveBeenCalledWith({ data: { id: ID } })
    );
  });

  it("repeats the meeting line with the address while the project waits for review", () => {
    renderBlock("submitted", null, () => Promise.resolve(), {
      asksReferral: false,
      meetingAddress: "dana@acme.example",
    });
    expect(
      screen.getByText(
        "Staff review it next. If you are a new project partner, we may contact you at dana@acme.example to set up a short meeting."
      )
    ).toBeTruthy();
  });

  it("shows no meeting line for a proposer who is not new", () => {
    renderBlock("submitted", null, () => Promise.resolve(), {
      asksReferral: false,
      meetingAddress: null,
    });
    expect(screen.queryByText(/short meeting/u)).toBeNull();
  });
});
