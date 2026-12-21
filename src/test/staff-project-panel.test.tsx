// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type * as React from "react";
import { useState } from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { renderWithQueryClient } from "./shared/query-client";

// The real module beside the stub `Link`: the staff reads' `queryFn`s call
// `isRedirect` on every failure.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    ...rest
  }: { children: React.ReactNode } & Record<string, unknown>) => (
    <a {...rest}>{children}</a>
  ),
  useRouter: () => ({
    clearCache: vi.fn(),
    latestLocation: { pathname: "/projects/p" },
    navigate: vi.fn(),
  }),
}));

const {
  performTransition,
  forceSetProjectStatus,
  hardDeleteProject,
  restoreProject,
  softDeleteProject,
  updateProjectMentorship,
  updateProjectPrograms,
  updateProjectProposer,
} = vi.hoisted(() => ({
  performTransition: vi.fn(),
  forceSetProjectStatus: vi.fn(),
  hardDeleteProject: vi.fn(),
  restoreProject: vi.fn(),
  softDeleteProject: vi.fn(),
  updateProjectMentorship: vi.fn(),
  updateProjectPrograms: vi.fn(),
  updateProjectProposer: vi.fn(),
}));
vi.mock("#/server/projects", () => ({
  duplicateProject: vi.fn(),
  performTransition,
  forceSetProjectStatus,
  hardDeleteProject,
  restoreProject,
  softDeleteProject,
  updateProjectMentorship,
  updateProjectPrograms,
  updateProjectProposer,
}));

const { listProjectCategories, setProjectCategories } = vi.hoisted(() => ({
  listProjectCategories: vi.fn(),
  setProjectCategories: vi.fn(),
}));
vi.mock("#/server/categories", () => ({
  listProjectCategories,
  setProjectCategories,
  // The categorizer's controls (#31) have their own test file.
  getProjectCategorization: vi.fn(() =>
    Promise.resolve({ attempt: null, regenerable: true })
  ),
}));
// The real control loads the category list through its own server function;
// a checkbox per known id is enough to drive the section's draft and save.
vi.mock("#/components/category-multi-select", () => ({
  categoriesQuery: () => ({ queryKey: ["categories", "project"] }),
}));
vi.mock("#/components/project-category-picker", () => ({
  ProjectCategoryPicker: ({
    onChange,
    value,
  }: {
    onChange: (ids: string[]) => void;
    value: string[];
  }) => (
    <label>
      <input
        checked={value.includes(CATEGORY_ID)}
        onChange={(e) => onChange(e.target.checked ? [CATEGORY_ID] : [])}
        type="checkbox"
      />
      Robotics
    </label>
  ),
}));
vi.mock("#/server/users", () => ({
  searchUsers: vi.fn().mockResolvedValue([]),
}));
const CATEGORY_ID = "22222222-2222-4222-8222-222222222222";

const {
  listProjectEditLog,
  getProposerForEdit,
  getProjectMentorship,
  getProjectPrograms,
} = vi.hoisted(() => ({
  listProjectEditLog: vi.fn(),
  getProposerForEdit: vi.fn(),
  getProjectMentorship: vi.fn(),
  getProjectPrograms: vi.fn(),
}));
vi.mock("#/server/scope-assessment", () => ({
  assessProjectScope: vi.fn(() => Promise.resolve(null)),
  getScopeAssessment: vi.fn(() => Promise.resolve(null)),
}));

const { getSocialSummary } = vi.hoisted(() => ({
  getSocialSummary: vi.fn(() =>
    Promise.resolve({
      isManual: false,
      automaticEnabled: false,
      current: false,
      refreshable: false,
      summary: null,
      summaryAttempt: null,
      updatedAt: null,
    })
  ),
}));
vi.mock("#/server/social-summary", () => ({
  getSocialSummary,
  regenerateSocialSummary: vi.fn(),
  saveSocialSummary: vi.fn(),
}));
vi.mock("#/server/similarity", () => ({
  getSimilarity: vi.fn(() =>
    Promise.resolve({
      attempt: null,
      computed: false,
      computedAt: null,
      refreshable: false,
    })
  ),
  recomputeSimilarity: vi.fn(),
}));
const PROGRAM_A = "00000000-0000-0000-0000-00000000pg01";

vi.mock("#/server/programs", () => ({
  listPrograms: () =>
    Promise.resolve({
      rows: [
        { id: PROGRAM_A, courseId: "Program", courseName: "A" },
        {
          id: "00000000-0000-0000-0000-00000000pg02",
          courseId: "Program",
          courseName: "B",
        },
      ],
    }),
}));

vi.mock("#/server/projects-queries", () => ({
  listProjectEditLog,
  getProposerForEdit,
  getProjectMentorship,
  getProjectPrograms,
}));

// Radix's Checkbox measures itself on mount; jsdom ships no ResizeObserver.
class ResizeObserverStub {
  observe() {
    // no-op
  }
  unobserve() {
    // no-op
  }
  disconnect() {
    // no-op
  }
}
globalThis.ResizeObserver ??=
  ResizeObserverStub as unknown as typeof ResizeObserver;

import { StaffProjectPanel } from "#/components/staff-project-panel";
import {
  SAVED_BUT_NOT_RELOADED,
  staffProjectKeys,
} from "#/lib/staff-project-queries";
import { deferred } from "./shared/deferred";

afterEach(cleanup);
beforeEach(() => {
  performTransition.mockReset();
  forceSetProjectStatus.mockReset();
  hardDeleteProject.mockReset();
  restoreProject.mockReset();
  softDeleteProject.mockReset();
  listProjectEditLog.mockReset();
  getProposerForEdit.mockReset();
  getProjectMentorship.mockReset();
  getProjectPrograms.mockReset();
  updateProjectMentorship.mockReset();
  updateProjectProposer.mockReset();
  listProjectCategories.mockReset();
  setProjectCategories.mockReset();

  performTransition.mockResolvedValue({});
  forceSetProjectStatus.mockResolvedValue({});
  updateProjectMentorship.mockResolvedValue({ id: PROJECT_ID, updated: true });
  updateProjectProposer.mockResolvedValue({ id: PROJECT_ID, updated: true });
  listProjectCategories.mockResolvedValue({ rows: [] });
  setProjectCategories.mockResolvedValue({ ok: true });
  listProjectEditLog.mockResolvedValue({ rows: [] });
  getProjectMentorship.mockResolvedValue({
    mentorEmail: "",
    mentorName: null,
  });
  getProjectPrograms.mockResolvedValue(programsRecord());
  getProposerForEdit.mockResolvedValue({
    accountLinked: true,
    accountName: "proposer@example.com",
    email: "proposer@example.com",
    referralDetail: null,
    referralSource: null,
    studentProposed: false,
  });
});

const PROJECT_ID = "00000000-0000-0000-0000-0000000000p1";

const PROGRAM_B = "00000000-0000-0000-0000-00000000pg02";

/** What `getProjectPrograms` answers, a project in no program by default. */
function programsRecord(
  programIds: string[] = [],
  { acceptingApplicants = true, teamsSupported = 1 } = {}
) {
  return {
    acceptingApplicants,
    programs: programIds.map((id) => ({
      id,
      courseId: "Program",
      courseName: id === PROGRAM_A ? "A" : "B",
    })),
    teamsSupported,
  };
}

function project(status: string, id = PROJECT_ID) {
  return { id, status, deletedAt: null };
}

// Keyed on the id, as the route renders it: a rerender with a new id is the
// remount the route relies on to drop the previous project's drafts.
function panel(status: string, id = PROJECT_ID, viewerIsOwner = false) {
  return (
    <StaffProjectPanel
      canDuplicate={false}
      copies={[]}
      key={id}
      onChanged={() => Promise.resolve()}
      project={project(status, id)}
      proposerIsNew={null}
      viewerIsOwner={viewerIsOwner}
    />
  );
}

/** The Programs and teams Save, enabled once the section's load lands. */
async function enabledProgramsSave() {
  const save = screen.getByRole("button", { name: "Save programs and teams" });
  await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  return save;
}

function renderPanel(status: string, viewerIsOwner = false) {
  return renderWithQueryClient(panel(status, PROJECT_ID, viewerIsOwner));
}

/** The Mentor email field, once its load has landed and enabled Save. */
async function loadedMentorInput() {
  const save = screen.getByRole("button", { name: "Save mentor" });
  await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  return screen.getByLabelText("Mentor email") as HTMLInputElement;
}

/** The confirm a save that would email someone opens (#379). */
function confirmDialog(title: string) {
  return within(screen.getByRole("dialog", { name: title }));
}

describe("StaffProjectPanel section order", () => {
  it("shows the ten sections in the order #322, #450, #498 and #631 asked for", async () => {
    renderPanel("submitted");
    await screen.findByLabelText("Proposer email");
    const titles = Array.from(document.querySelectorAll("h3")).map(
      (h) => h.textContent
    );
    expect(titles).toEqual([
      "Status",
      // Placing a project is the decision staff make right after deciding
      // whether to take it, and before deciding whose it is (#450).
      "Programs and teams",
      "Proposer",
      "Mentor",
      "Scope assessment",
      "Categories",
      // After the categories, where #498 put it: the last thing staff check
      // before a project goes out, and the only section about how the project
      // looks to someone who never opens the page.
      "Social preview",
      // Beside the preview, the other AI output, which is not about the
      // preview: what places the project in Similar projects and Recommended
      // for you (#631).
      "Similarity",
      "Edit log",
      "Danger zone",
    ]);
  });
});

describe("StaffProjectPanel run again (#489)", () => {
  function renderRunAgain(viewerIsOwner = false) {
    return renderWithQueryClient(
      <StaffProjectPanel
        canDuplicate
        copies={[]}
        onChanged={() => Promise.resolve()}
        project={project("archived")}
        proposerIsNew={null}
        viewerIsOwner={viewerIsOwner}
      />
    );
  }

  it("sits between the edit log and the danger zone", async () => {
    renderRunAgain();
    await screen.findByLabelText("Proposer email");
    const titles = Array.from(document.querySelectorAll("h3")).map(
      (h) => h.textContent
    );
    expect(titles.slice(-3)).toEqual(["Edit log", "Run again", "Danger zone"]);
  });

  it("names the proposer the duplicate would email", async () => {
    renderRunAgain();
    await screen.findByDisplayValue("proposer@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Duplicate as draft" }));
    expect(
      confirmDialog("Duplicate as a new draft?").getByRole("checkbox", {
        name: "Email proposer@example.com",
      })
    ).toBeDefined();
  });

  it("offers no email box to staff duplicating their own", async () => {
    renderRunAgain(true);
    await screen.findByDisplayValue("proposer@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Duplicate as draft" }));
    expect(
      confirmDialog("Duplicate as a new draft?").queryByRole("checkbox")
    ).toBeNull();
  });

  it("does not name a closed account's placeholder address", async () => {
    getProposerForEdit.mockResolvedValue({
      accountLinked: true,
      accountName: "Deleted user",
      email: "deleted-1@invalid",
      referralDetail: null,
      referralSource: null,
      studentProposed: false,
    });
    renderRunAgain();
    await screen.findByDisplayValue("deleted-1@invalid");
    fireEvent.click(screen.getByRole("button", { name: "Duplicate as draft" }));
    const dialog = screen.getByRole("dialog", {
      name: "Duplicate as a new draft?",
    });
    expect(dialog.textContent).not.toContain("@invalid");
  });
});

describe("StaffProjectPanel proposer block", () => {
  it("renders the proposer's link state in the panel body", async () => {
    // ProposerSummary is unit tested on its own; this asserts the panel
    // actually renders it, which is the half a component test cannot cover.
    renderPanel("submitted");

    await waitFor(() =>
      expect(screen.getByText("Account linked")).toBeTruthy()
    );
    expect(screen.getAllByText("proposer@example.com").length).toBeGreaterThan(
      0
    );
  });

  it("keeps Save disabled until the draft differs from the saved address", async () => {
    renderPanel("submitted");
    const save = (await screen.findByRole("button", {
      name: "Save proposer",
    })) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    // Linked, so the field is locked and Re-assign is the way in (see
    // proposer-picker.test.tsx); unlink through the dialog to make a change.
    fireEvent.click(screen.getByRole("button", { name: "Re-assign" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Remove the link and set an external proposer",
      })
    );
    await waitFor(() => expect(save.disabled).toBe(false));
  });

  it("saves the student-proposed mark with the link, and enables Save on the mark alone", async () => {
    renderPanel("submitted");
    const save = (await screen.findByRole("button", {
      name: "Save proposer",
    })) as HTMLButtonElement;
    const mark = screen.getByRole("checkbox", { name: "Student proposed" });
    expect(mark.getAttribute("aria-checked")).toBe("false");
    expect(
      screen.getByText("Shown as a badge on the card and project page.")
    ).toBeTruthy();
    expect(save.disabled).toBe(true);
    fireEvent.click(mark);
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    // The mark alone mails nobody, so no confirm stands between the click
    // and the save (#379).
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(updateProjectProposer).toHaveBeenCalledWith({
        data: {
          id: PROJECT_ID,
          proposerEmail: "proposer@example.com",
          sendEmail: true,
          studentProposed: true,
        },
      })
    );
    // One save, one reload of the record, as with the address.
    await waitFor(() => expect(getProposerForEdit).toHaveBeenCalledTimes(2));
  });

  it("links an external address with one save and reloads the record", async () => {
    getProposerForEdit.mockResolvedValueOnce({
      accountLinked: false,
      accountName: null,
      email: "",
      studentProposed: false,
    });
    renderPanel("submitted");
    const input = (await screen.findByLabelText(
      "Proposer email"
    )) as HTMLInputElement;
    fireEvent.change(input, { target: { value: " partner@example.com " } });
    fireEvent.click(screen.getByRole("button", { name: "Save proposer" }));

    // A new address is announced before it is saved (#379).
    const dialog = confirmDialog("Save the proposer?");
    expect(
      dialog.getByText("This assigns the project to partner@example.com.")
    ).toBeTruthy();
    expect(
      dialog
        .getByRole("checkbox", { name: "Email partner@example.com" })
        .getAttribute("aria-checked")
    ).toBe("true");
    expect(
      dialog.getByText(
        "Uncheck to skip the email; the in-app notification is still sent."
      )
    ).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Save proposer" }));

    await waitFor(() =>
      expect(updateProjectProposer).toHaveBeenCalledWith({
        data: {
          id: PROJECT_ID,
          proposerEmail: "partner@example.com",
          sendEmail: true,
          studentProposed: false,
        },
      })
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Once on mount, once after the save, and the log alongside it.
    await waitFor(() => expect(getProposerForEdit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(2));
  });

  it("unlinks through the dialog and sends an empty address", async () => {
    renderPanel("submitted");
    await screen.findByLabelText("Proposer email");
    fireEvent.click(screen.getByRole("button", { name: "Re-assign" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Remove the link and set an external proposer",
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save proposer" }));

    // An unlink tells nobody, so nothing asks about an email.
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(updateProjectProposer).toHaveBeenCalledWith({
        data: {
          id: PROJECT_ID,
          proposerEmail: "",
          sendEmail: true,
          studentProposed: false,
        },
      })
    );
  });

  it("sends sendEmail: false when the confirm's box is unchecked, and the same address in another case asks nothing", async () => {
    renderPanel("submitted");
    const input = (await screen.findByLabelText(
      "Proposer email"
    )) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Re-assign" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Remove the link and set an external proposer",
      })
    );
    fireEvent.change(input, { target: { value: "new@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save proposer" }));

    const dialog = confirmDialog("Save the proposer?");
    fireEvent.click(
      dialog.getByRole("checkbox", { name: "Email new@example.com" })
    );
    fireEvent.click(dialog.getByRole("button", { name: "Save proposer" }));
    await waitFor(() =>
      expect(updateProjectProposer.mock.calls[0]?.[0].data.sendEmail).toBe(
        false
      )
    );

    // The server lowercases before it compares, so a case-only retype of
    // the saved address is not a change there and mails nobody: no confirm.
    cleanup();
    renderPanel("submitted");
    const again = (await screen.findByLabelText(
      "Proposer email"
    )) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Re-assign" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Remove the link and set an external proposer",
      })
    );
    fireEvent.change(again, { target: { value: "Proposer@Example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save proposer" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(updateProjectProposer).toHaveBeenCalledTimes(2));
  });

  it("gives the transition dialog the new address without a reload", async () => {
    // The dialog's checkbox reads the panel's copy of the record. A save
    // has to refresh that copy, or the dialog offers to email the old
    // proposer.
    getProposerForEdit
      .mockResolvedValueOnce({
        accountLinked: false,
        accountName: null,
        email: "",
      })
      .mockResolvedValueOnce({
        accountLinked: false,
        accountName: null,
        email: "partner@example.com",
      });
    renderPanel("submitted");
    const input = (await screen.findByLabelText(
      "Proposer email"
    )) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "partner@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save proposer" }));
    fireEvent.click(
      confirmDialog("Save the proposer?").getByRole("button", {
        name: "Save proposer",
      })
    );
    await waitFor(() => expect(getProposerForEdit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByTitle(/^Move to Approved\./u));
    await waitFor(() =>
      expect(screen.getByText("Email partner@example.com")).toBeTruthy()
    );
  });

  it("reports a failed load in the section and offers no Save", async () => {
    getProposerForEdit.mockRejectedValueOnce(new Error("Forbidden"));
    renderPanel("submitted");
    expect(await screen.findByText("Forbidden")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save proposer" })).toBeNull();
    expect(screen.queryByLabelText("Proposer email")).toBeNull();
  });

  it("reports a failed save and keeps the draft", async () => {
    getProposerForEdit.mockResolvedValueOnce({
      accountLinked: false,
      accountName: null,
      email: "",
      studentProposed: false,
    });
    updateProjectProposer.mockRejectedValueOnce(new Error("Forbidden"));
    renderPanel("submitted");
    const input = (await screen.findByLabelText(
      "Proposer email"
    )) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "partner@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save proposer" }));
    const dialog = confirmDialog("Save the proposer?");
    fireEvent.click(dialog.getByRole("button", { name: "Save proposer" }));

    // The failure shows in the open confirm, and only there.
    expect(await dialog.findByText("Forbidden")).toBeTruthy();
    expect(screen.getAllByText("Forbidden")).toHaveLength(1);
    expect(input.value).toBe("partner@example.com");
  });

  it("says no account yet when the address has not been claimed", async () => {
    getProposerForEdit.mockResolvedValue({
      accountLinked: false,
      accountName: null,
      email: "external@x.com",
      studentProposed: false,
    });
    renderPanel("submitted");

    await waitFor(() =>
      expect(screen.getByText("No account yet")).toBeTruthy()
    );
  });
});

describe("StaffProjectPanel review-email control", () => {
  it("shows the checkbox checked and names the address for the Approved dialog", async () => {
    renderPanel("submitted");
    fireEvent.click(screen.getByTitle(/^Move to Approved\./u));

    await waitFor(() =>
      expect(screen.getByText("Email proposer@example.com")).toBeTruthy()
    );
    const checkbox = screen.getByRole("checkbox");
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    expect(checkbox.hasAttribute("disabled")).toBe(false);
    // The bell row is not the email's to skip (#379).
    expect(
      screen.getByText(
        "Uncheck to skip the email; the in-app notification is still sent."
      )
    ).toBeTruthy();
  });

  it("shows the checkbox for the Draft dialog and holds Confirm until a comment is typed", async () => {
    // Returning a submission to draft emails the proposer like changes
    // requested does, so the staff skip applies and the comment is required.
    renderPanel("submitted");
    fireEvent.click(screen.getByTitle(/^Move to Draft\./u));

    await waitFor(() =>
      expect(screen.getByText("Email proposer@example.com")).toBeTruthy()
    );
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Scope this to one term." },
    });
    expect(confirm.hasAttribute("disabled")).toBe(false);
  });

  it("shows no checkbox at all for the Published dialog", async () => {
    renderPanel("approved");
    fireEvent.click(screen.getByTitle(/^Move to Published\./u));

    await waitFor(() =>
      expect(screen.getByText("Move to Published")).toBeTruthy()
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows the disabled no-address-on-file state when the proposer has no address", async () => {
    getProposerForEdit.mockResolvedValue({
      accountLinked: false,
      accountName: null,
      email: "",
      studentProposed: false,
    });
    renderPanel("submitted");
    fireEvent.click(screen.getByTitle(/^Move to Approved\./u));

    await waitFor(() =>
      expect(
        screen.getByText("No address on file, no email will be sent")
      ).toBeTruthy()
    );
    const checkbox = screen.getByRole("checkbox");
    expect(checkbox.hasAttribute("disabled")).toBe(true);
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
  });

  it("sends sendEmail: false when the checked box is unchecked before confirming", async () => {
    renderPanel("submitted");
    // The box stays disabled until the proposer's address has loaded.
    await screen.findByLabelText("Proposer email");
    fireEvent.click(screen.getByTitle(/^Move to Approved\./u));
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeTruthy());

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(performTransition).toHaveBeenCalledTimes(1));
    expect(performTransition).toHaveBeenCalledWith({
      data: {
        id: PROJECT_ID,
        status: "approved",
        comment: "",
        sendEmail: false,
      },
    });
  });

  it("still sends sendEmail: true with no address on file, leaving the server to decide who is reachable", async () => {
    // The flag means "staff did not opt out", not "there is someone to mail".
    // Gating it on the proposer's address here used to mute the review-inbox
    // notice on a Submitted transition, which does not involve the proposer at
    // all. The server declines to mail a proposer it cannot resolve.
    getProposerForEdit.mockResolvedValue({
      accountLinked: false,
      accountName: null,
      email: "",
      studentProposed: false,
    });
    renderPanel("submitted");
    fireEvent.click(screen.getByTitle(/^Move to Approved\./u));
    await waitFor(() =>
      expect(
        screen.getByText("No address on file, no email will be sent")
      ).toBeTruthy()
    );

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(performTransition).toHaveBeenCalledTimes(1));
    expect(performTransition).toHaveBeenCalledWith({
      data: {
        id: PROJECT_ID,
        status: "approved",
        comment: "",
        sendEmail: true,
      },
    });
  });

  it("sends sendEmail: true on a Submitted transition, which emails the staff inbox", async () => {
    // No checkbox renders for this transition, so nothing in the UI could ever
    // set the flag false. Every other assertion in this suite checks for
    // false, which is how a panel that always muted mail passed the whole
    // suite once already.
    getProposerForEdit.mockResolvedValue({
      accountLinked: false,
      accountName: null,
      email: "",
      studentProposed: false,
    });
    renderPanel("draft");
    fireEvent.click(screen.getByTitle(/^Move to Submitted\./u));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy()
    );
    expect(screen.queryByRole("checkbox")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(performTransition).toHaveBeenCalledTimes(1));
    expect(performTransition).toHaveBeenCalledWith({
      data: {
        id: PROJECT_ID,
        status: "submitted",
        comment: "",
        sendEmail: true,
      },
    });
  });
});

describe("StaffProjectPanel new proposer (#783)", () => {
  // Radix Select reads a few DOM APIs jsdom omits.
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn();
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
  });

  const HINT = /^None of their projects has been approved yet\./u;

  /**
   * The page as far as the badge goes: the flag comes from the loader, and
   * `onChanged` reruns it, here answering with what the server would say
   * after the save or transition.
   */
  function Page({ after }: { after: boolean | null }) {
    const [isNew, setIsNew] = useState<boolean | null>(true);
    return (
      <StaffProjectPanel
        canDuplicate={false}
        copies={[]}
        onChanged={() => {
          setIsNew(after);
          return Promise.resolve();
        }}
        project={project("submitted")}
        proposerIsNew={isNew}
        viewerIsOwner={false}
      />
    );
  }

  it("badges a new proposer with the hint, and nobody else", async () => {
    const { rerender } = renderWithQueryClient(
      <StaffProjectPanel
        canDuplicate={false}
        copies={[]}
        onChanged={() => Promise.resolve()}
        project={project("submitted")}
        proposerIsNew={true}
        viewerIsOwner={false}
      />
    );
    expect(screen.getByText("New proposer")).toBeTruthy();
    expect(screen.getByText(HINT)).toBeTruthy();
    for (const flag of [false, null]) {
      rerender(
        <StaffProjectPanel
          canDuplicate={false}
          copies={[]}
          onChanged={() => Promise.resolve()}
          project={project("submitted")}
          proposerIsNew={flag}
          viewerIsOwner={false}
        />
      );
      expect(screen.queryByText("New proposer")).toBeNull();
    }
    await screen.findByLabelText("Proposer email");
  });

  it("takes the badge away when an approval reruns the page, without a reload", async () => {
    renderWithQueryClient(<Page after={false} />);
    expect(screen.getByText("New proposer")).toBeTruthy();
    fireEvent.click(screen.getByTitle(/^Move to Approved\./u));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByText("New proposer")).toBeNull());
  });

  it("takes the badge away when a proposer save reruns the page", async () => {
    renderWithQueryClient(<Page after={false} />);
    const save = (await screen.findByRole("button", {
      name: "Save proposer",
    })) as HTMLButtonElement;
    fireEvent.click(screen.getByRole("checkbox", { name: "Student proposed" }));
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByText("New proposer")).toBeNull());
  });

  function chooseReferral(name: string) {
    fireEvent.keyDown(
      screen.getByRole("combobox", {
        name: "How did you hear about EECS Capstone?",
      }),
      { key: "ArrowDown" }
    );
    fireEvent.click(screen.getByRole("option", { name }));
  }

  it("prefills the answer and saves a change to it under the one Save", async () => {
    getProposerForEdit.mockResolvedValue({
      accountLinked: true,
      accountName: "proposer@example.com",
      email: "proposer@example.com",
      referralDetail: "Dana",
      referralSource: "colleague",
      studentProposed: false,
    });
    renderPanel("submitted");
    const save = (await screen.findByRole("button", {
      name: "Save proposer",
    })) as HTMLButtonElement;
    const detail = (await screen.findByLabelText(
      "Who or where? (optional)"
    )) as HTMLInputElement;
    expect(detail.value).toBe("Dana");
    expect(save.disabled).toBe(true);

    chooseReferral("An event");
    fireEvent.change(screen.getByLabelText("Who or where? (optional)"), {
      target: { value: "Career fair" },
    });
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() =>
      expect(updateProjectProposer).toHaveBeenCalledWith({
        data: {
          id: PROJECT_ID,
          proposerEmail: "proposer@example.com",
          referral: { detail: "Career fair", source: "event" },
          sendEmail: true,
          studentProposed: false,
        },
      })
    );
  });

  it("clears the pair when staff choose no answer", async () => {
    getProposerForEdit.mockResolvedValue({
      accountLinked: true,
      accountName: "proposer@example.com",
      email: "proposer@example.com",
      referralDetail: "Dana",
      referralSource: "colleague",
      studentProposed: false,
    });
    renderPanel("submitted");
    await screen.findByLabelText("Who or where? (optional)");
    chooseReferral("No answer");
    fireEvent.click(screen.getByRole("button", { name: "Save proposer" }));
    await waitFor(() =>
      expect(updateProjectProposer).toHaveBeenCalledWith({
        data: expect.objectContaining({
          referral: { detail: null, source: null },
        }),
      })
    );
  });

  it("follows an answer that arrived since the panel loaded, so the next Save keeps it", async () => {
    // Loaded before the proposer answered; the reread after an unrelated
    // save brings the answer. An untouched pair shows it and sends nothing.
    const record = {
      accountLinked: true,
      accountName: "proposer@example.com",
      email: "proposer@example.com",
      studentProposed: false,
    };
    getProposerForEdit
      .mockResolvedValueOnce({
        ...record,
        referralDetail: null,
        referralSource: null,
      })
      .mockResolvedValue({
        ...record,
        referralDetail: "Dana",
        referralSource: "colleague",
        studentProposed: true,
      });
    renderPanel("submitted");
    fireEvent.click(await screen.findByLabelText("Student proposed"));
    fireEvent.click(screen.getByRole("button", { name: "Save proposer" }));
    await waitFor(() => expect(getProposerForEdit).toHaveBeenCalledTimes(2));

    const detail = (await screen.findByLabelText(
      "Who or where? (optional)"
    )) as HTMLInputElement;
    expect(detail.value).toBe("Dana");
    const save = screen.getByRole("button", {
      name: "Save proposer",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("Student proposed"));
    fireEvent.click(save);
    await waitFor(() => expect(updateProjectProposer).toHaveBeenCalledTimes(2));
    expect(updateProjectProposer.mock.calls[1][0].data).not.toHaveProperty(
      "referral"
    );
  });

  it("keeps an answer typed while a save was in flight", async () => {
    getProposerForEdit.mockResolvedValue({
      accountLinked: true,
      accountName: "proposer@example.com",
      email: "proposer@example.com",
      referralDetail: null,
      referralSource: null,
      studentProposed: false,
    });
    let land: () => void = () => undefined;
    updateProjectProposer.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        land = resolve;
      })
    );
    renderPanel("submitted");
    fireEvent.click(await screen.findByLabelText("Student proposed"));
    fireEvent.click(screen.getByRole("button", { name: "Save proposer" }));
    chooseReferral("An event");
    land();
    await waitFor(() => expect(getProposerForEdit).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Save proposer",
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    expect(screen.getByLabelText("Who or where? (optional)")).toBeTruthy();
  });
});

describe("StaffProjectPanel mentor block", () => {
  it("prefills the saved record and shows the mentor's account like the proposer's", async () => {
    getProjectMentorship.mockResolvedValue({
      mentorEmail: "mentor@x.test",
      mentorName: "Dana Lee",
    });
    renderPanel("submitted");

    const input = await loadedMentorInput();
    expect(input.value).toBe("mentor@x.test");
    // Same shape as the Proposer section (#304): name, link pill, address.
    expect(await screen.findByText("Dana Lee")).toBeTruthy();
    expect(screen.getAllByText("Account linked")).toHaveLength(2);
    expect(screen.getByText("mentor@x.test")).toBeTruthy();
    // The address is the whole record since #402: no radio group and no
    // preview of a public badge, since nothing about the mentor is public.
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByText("Public listing shows:")).toBeNull();
    // Student proposed lives in the Proposer section now (#336), not here.
  });

  it("says a mentor with no account links on sign-up while the proposer's says verify", async () => {
    // Both unlinked at once, so the assertion is a divergence rather than an
    // absence. Mentorship has no `mentor_id` and no claim, so the name
    // resolves by address at read time and sign-up really is the moment a
    // mentor links; a project is claimed only by a verified address
    // (ADR-0007). See "Mentorship is one nullable address" in
    // docs/QUIRKS.md, and #466.
    getProjectMentorship.mockResolvedValue({
      mentorEmail: "mentor@x.test",
      mentorName: null,
    });
    getProposerForEdit.mockResolvedValue({
      accountLinked: false,
      accountName: null,
      email: "outsider@example.com",
      studentProposed: false,
    });
    renderPanel("submitted");
    await waitFor(() =>
      expect(screen.getAllByText("No account yet")).toHaveLength(2)
    );
    // Scoped to each section, because the unlinked summary renders no label:
    // counting the two literals across the whole panel would pass just as
    // well with the hints swapped between the two components, which is the
    // regression this exists to catch.
    const sectionFor = (title: string) => {
      const section = screen
        .getByRole("heading", { level: 3, name: title })
        .closest("section");
      if (!section) {
        throw new Error(`No section for ${title}`);
      }
      return within(section);
    };
    expect(
      sectionFor("Proposer").getByText(
        "Links automatically when they verify this address."
      )
    ).toBeTruthy();
    expect(
      sectionFor("Mentor").getByText(
        "Links automatically when they sign up with this address."
      )
    ).toBeTruthy();
  });

  it("saves the address through the server function and reloads the record", async () => {
    renderPanel("submitted");
    const input = await loadedMentorInput();
    fireEvent.change(input, { target: { value: " other@x.test " } });
    fireEvent.click(screen.getByRole("button", { name: "Save mentor" }));

    // A new address is announced before it is saved, and the mentor has no
    // bell row, so the line says they will not be told (#379).
    const dialog = confirmDialog("Save the mentor?");
    expect(
      dialog.getByText("This names other@x.test as the mentor.")
    ).toBeTruthy();
    expect(
      dialog
        .getByRole("checkbox", { name: "Email other@x.test" })
        .getAttribute("aria-checked")
    ).toBe("true");
    expect(dialog.getByText("Uncheck and they will not be told.")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Save mentor" }));

    await waitFor(() =>
      expect(updateProjectMentorship).toHaveBeenCalledWith({
        data: {
          id: PROJECT_ID,
          mentorEmail: "other@x.test",
          sendEmail: true,
        },
      })
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Once on mount, once after the save.
    await waitFor(() => expect(getProjectMentorship).toHaveBeenCalledTimes(2));
  });

  it("saves a case-only retype with no confirm, and sends sendEmail: false when the box is unchecked", async () => {
    getProjectMentorship.mockResolvedValue({
      mentorEmail: "kept@x.test",
      mentorName: null,
    });
    renderPanel("submitted");
    await screen.findByDisplayValue("kept@x.test");
    // Once under the mentor field, once under the proposer picker, and both
    // say the confirm carries a skip (#466).
    expect(
      screen.getAllByText(
        "Saving a new address emails it; the confirm that opens lets you skip",
        { exact: false }
      )
    ).toHaveLength(2);
    // The same address in another case is not a new one, compared the way
    // the server compares (#385), so no dialog announces an email.
    fireEvent.change(screen.getByLabelText("Mentor email"), {
      target: { value: "Kept@x.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save mentor" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(updateProjectMentorship).toHaveBeenCalledWith({
        data: {
          id: PROJECT_ID,
          mentorEmail: "Kept@x.test",
          sendEmail: true,
        },
      })
    );

    fireEvent.change(screen.getByLabelText("Mentor email"), {
      target: { value: "next@x.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save mentor" }));
    const dialog = confirmDialog("Save the mentor?");
    fireEvent.click(
      dialog.getByRole("checkbox", { name: "Email next@x.test" })
    );
    fireEvent.click(dialog.getByRole("button", { name: "Save mentor" }));
    await waitFor(() =>
      expect(updateProjectMentorship.mock.calls[1]?.[0].data).toEqual({
        id: PROJECT_ID,
        mentorEmail: "next@x.test",
        sendEmail: false,
      })
    );
  });

  it("checks the box again after a Cancel, so a skip is about one save", async () => {
    renderPanel("submitted");
    fireEvent.change(await loadedMentorInput(), {
      target: { value: "next@x.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save mentor" }));
    let dialog = confirmDialog("Save the mentor?");
    fireEvent.click(
      dialog.getByRole("checkbox", { name: "Email next@x.test" })
    );
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Save mentor" }));
    dialog = confirmDialog("Save the mentor?");
    expect(
      dialog
        .getByRole("checkbox", { name: "Email next@x.test" })
        .getAttribute("aria-checked")
    ).toBe("true");
  });

  it("keeps a failed save's error inside the open confirm", async () => {
    updateProjectMentorship.mockRejectedValueOnce(new Error("SES is down"));
    renderPanel("submitted");
    fireEvent.change(await loadedMentorInput(), {
      target: { value: "next@x.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save mentor" }));
    const dialog = confirmDialog("Save the mentor?");
    fireEvent.click(dialog.getByRole("button", { name: "Save mentor" }));
    expect(await dialog.findByText("SES is down")).toBeTruthy();
    expect(screen.getAllByText("SES is down")).toHaveLength(1);
  });
});

describe("StaffProjectPanel hard delete email", () => {
  it("offers the skip to staff deleting someone else's draft, and sends the choice", async () => {
    hardDeleteProject.mockResolvedValue({ id: PROJECT_ID });
    renderPanel("draft");
    await screen.findByLabelText("Proposer email");
    fireEvent.click(screen.getByRole("button", { name: "Hard delete" }));

    const dialog = within(
      screen.getByRole("alertdialog", {
        name: "Permanently delete this draft?",
      })
    );
    const box = dialog.getByRole("checkbox", {
      name: "Email proposer@example.com",
    });
    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(dialog.getByText("Uncheck and they will not be told.")).toBeTruthy();
    fireEvent.click(box);
    fireEvent.click(dialog.getByRole("button", { name: "Hard delete" }));

    await waitFor(() =>
      expect(hardDeleteProject).toHaveBeenCalledWith({
        data: { id: PROJECT_ID, sendEmail: false },
      })
    );
  });

  it("offers no skip when staff delete their own draft, since nobody is emailed", async () => {
    renderPanel("draft", true);
    await screen.findByLabelText("Proposer email");
    fireEvent.click(screen.getByRole("button", { name: "Hard delete" }));

    const dialog = within(
      screen.getByRole("alertdialog", {
        name: "Permanently delete this draft?",
      })
    );
    expect(dialog.queryByRole("checkbox")).toBeNull();
  });
});

describe("StaffProjectPanel mentor save gate", () => {
  it("keeps Save disabled until the record has loaded, so blank drafts cannot clear a mentor", async () => {
    let resolveLoad: (value: {
      mentorEmail: string;
      mentorName: string | null;
    }) => void = () => {
      // replaced below
    };
    getProjectMentorship.mockReturnValue(
      new Promise((resolve) => {
        resolveLoad = resolve;
      })
    );
    renderPanel("submitted");

    const save = screen.getByRole("button", { name: "Save mentor" });
    expect(save.hasAttribute("disabled")).toBe(true);
    fireEvent.click(save);
    expect(updateProjectMentorship).not.toHaveBeenCalled();

    resolveLoad({
      mentorEmail: "mentor@x.test",
      mentorName: null,
    });
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  });

  it("reports a failed load and keeps Save disabled", async () => {
    getProjectMentorship.mockRejectedValue(new Error("Forbidden"));
    renderPanel("submitted");
    expect(await screen.findByText("Forbidden")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Save mentor" })
        .hasAttribute("disabled")
    ).toBe(true);
  });
});

describe("StaffProjectPanel categories block", () => {
  it("prefills the saved list and keeps Save disabled until it has loaded", async () => {
    listProjectCategories.mockReturnValueOnce(new Promise(() => undefined));
    renderPanel("submitted");
    const save = screen.getByRole("button", {
      name: "Save categories",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(setProjectCategories).not.toHaveBeenCalled();
  });

  it("saves the draft through the server function and reloads the list", async () => {
    listProjectCategories.mockResolvedValue({
      rows: [{ id: CATEGORY_ID, name: "Robotics" }],
    });
    renderPanel("submitted");
    const box = (await screen.findByRole("checkbox", {
      name: "Robotics",
    })) as HTMLInputElement;
    await waitFor(() => expect(box.checked).toBe(true));
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save categories" }));

    await waitFor(() =>
      expect(setProjectCategories).toHaveBeenCalledWith({
        data: { projectId: PROJECT_ID, categoryIds: [] },
      })
    );
    await waitFor(() => expect(listProjectCategories).toHaveBeenCalledTimes(2));
  });
});

describe("StaffProjectPanel proposer and categories across a project change", () => {
  it("drops the previous project's drafts and disables both Saves while the next records load", async () => {
    const view = renderPanel("submitted");
    const input = (await screen.findByLabelText(
      "Proposer email"
    )) as HTMLInputElement;
    expect(input.value).toBe("proposer@example.com");

    getProposerForEdit.mockReturnValueOnce(new Promise(() => undefined));
    listProjectCategories.mockReturnValueOnce(new Promise(() => undefined));
    view.rerender(panel("submitted", "00000000-0000-0000-0000-0000000000p2"));

    expect(screen.queryByLabelText("Proposer email")).toBeNull();
    expect(screen.getByText("Loading the proposer...")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Save categories" })
        .hasAttribute("disabled")
    ).toBe(true);
  });

  // The Programs section loads its own record on mount rather than seeding
  // from the page's loader, which may be a five-minute-old preload (#762).
  it("renders the programs, teams supported and openings it loads", async () => {
    getProjectPrograms.mockResolvedValue(
      programsRecord([PROGRAM_A], {
        acceptingApplicants: false,
        teamsSupported: 2,
      })
    );
    renderWithQueryClient(panel("submitted"));

    await waitFor(() =>
      expect(
        screen
          .getByRole("checkbox", { name: "Program A" })
          .getAttribute("aria-checked")
      ).toBe("true")
    );
    expect(getProjectPrograms).toHaveBeenCalledWith({
      data: { projectId: PROJECT_ID },
    });
    expect(
      screen
        .getByRole("checkbox", { name: "Team is full" })
        .getAttribute("data-state")
    ).toBe("checked");
    expect(
      (screen.getByLabelText("Teams supported") as HTMLInputElement).value
    ).toBe("2");
  });

  // The draft starts blank, so a Save before the load lands would post an
  // empty set over the real one and read as a decision.
  it("keeps Save disabled until the load lands", async () => {
    let land: (record: ReturnType<typeof programsRecord>) => void = () =>
      undefined;
    getProjectPrograms.mockReturnValue(
      new Promise((resolve) => {
        land = resolve;
      })
    );
    renderWithQueryClient(panel("submitted"));
    await screen.findByLabelText("Proposer email");
    const save = screen.getByRole("button", {
      name: "Save programs and teams",
    });
    expect(save.hasAttribute("disabled")).toBe(true);

    land(programsRecord([PROGRAM_A]));

    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
  });

  it("says so in the section when the load fails, and keeps Save disabled", async () => {
    getProjectPrograms.mockRejectedValue(new Error("Forbidden"));
    renderWithQueryClient(panel("submitted"));

    expect(await screen.findByText("Forbidden")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Save programs and teams" })
        .hasAttribute("disabled")
    ).toBe(true);
  });

  it("loads the record again after its own save", async () => {
    updateProjectPrograms.mockResolvedValue({ id: PROJECT_ID, updated: true });
    renderWithQueryClient(panel("submitted"));
    fireEvent.click(await enabledProgramsSave());

    await waitFor(() => expect(getProjectPrograms).toHaveBeenCalledTimes(2));
  });

  // The panel's key remounts the section on a project change, and the mount
  // loads the next project's record. This asserts the consequence rather than
  // trusting the key's comment on the route (#450).
  it("shows the next project's programs rather than the previous one's", async () => {
    const next = "00000000-0000-0000-0000-0000000000p2";
    getProjectPrograms.mockImplementation(({ data }) =>
      Promise.resolve(
        programsRecord(data.projectId === PROJECT_ID ? [PROGRAM_A] : [])
      )
    );
    const view = renderWithQueryClient(panel("submitted"));
    await waitFor(() =>
      expect(
        screen
          .getByRole("checkbox", { name: "Program A" })
          .getAttribute("aria-checked")
      ).toBe("true")
    );

    view.rerender(panel("submitted", next));

    await waitFor(() =>
      expect(getProjectPrograms).toHaveBeenCalledWith({
        data: { projectId: next },
      })
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("checkbox", { name: "Program A" })
          .getAttribute("aria-checked")
      ).toBe("false")
    );
  });

  // Advisory, computed from the saved set rather than the draft, so it is
  // there on every visit to the panel and not only after an edit (#462).
  it("warns when the saved programs outnumber the teams supported", async () => {
    getProjectPrograms.mockResolvedValue(
      programsRecord([PROGRAM_A, PROGRAM_B])
    );
    renderWithQueryClient(panel("submitted"));
    expect(
      await screen.findByText(/supports 1 team but runs in 2 programs/u)
    ).toBeTruthy();
  });

  it("stays quiet when the programs fit the teams supported", async () => {
    getProjectPrograms.mockResolvedValue(programsRecord([PROGRAM_A]));
    renderWithQueryClient(panel("submitted"));
    await enabledProgramsSave();
    expect(screen.queryByText(/but runs in/u)).toBeNull();
  });

  it("follows the saved values, not the draft", async () => {
    getProjectPrograms.mockResolvedValue(
      programsRecord([PROGRAM_A, PROGRAM_B])
    );
    renderWithQueryClient(panel("submitted"));
    await screen.findByText(/supports 1 team but runs in 2 programs/u);

    // Raising the draft alone does not clear it: nothing is saved yet.
    fireEvent.change(screen.getByLabelText("Teams supported"), {
      target: { value: "2" },
    });
    expect(
      screen.getByText(/supports 1 team but runs in 2 programs/u)
    ).toBeTruthy();

    // The save's reload brings the saved values, and the warning with them.
    updateProjectPrograms.mockResolvedValue({ id: PROJECT_ID, updated: true });
    getProjectPrograms.mockResolvedValue(
      programsRecord([PROGRAM_A, PROGRAM_B], { teamsSupported: 2 })
    );
    fireEvent.click(await enabledProgramsSave());

    await waitFor(() => expect(screen.queryByText(/but runs in/u)).toBeNull());
  });

  // The checkbox reads in the glossary's direction and the column stores the
  // inverse, so a project still taking students shows an unchecked box (#491).
  it("shows the team as full only when the project stopped accepting", async () => {
    renderWithQueryClient(panel("submitted"));
    await enabledProgramsSave();
    expect(
      screen
        .getByRole("checkbox", { name: "Team is full" })
        .getAttribute("data-state")
    ).toBe("unchecked");
  });

  // Staff write this and so does the proposer, which is the dual write
  // ADR-0032 accepts. It rides the same Save as the other two (#468).
  it("saves teams supported through the same endpoint", async () => {
    updateProjectPrograms.mockResolvedValue({ id: PROJECT_ID, updated: true });
    renderWithQueryClient(panel("submitted"));
    const save = await enabledProgramsSave();

    fireEvent.change(screen.getByLabelText("Teams supported"), {
      target: { value: "3" },
    });
    fireEvent.click(save);

    await waitFor(() =>
      expect(updateProjectPrograms).toHaveBeenCalledWith({
        data: {
          id: PROJECT_ID,
          programIds: [],
          acceptingApplicants: true,
          teamsSupported: 3,
        },
      })
    );
  });

  // The panel says the proposer owns the field, which is the whole mitigation
  // ADR-0032 rests on: nothing tells either writer the other moved it.
  it("says the proposer can set teams supported back", async () => {
    renderWithQueryClient(panel("submitted"));
    await screen.findByLabelText("Proposer email");

    expect(
      screen.getByText(/the proposer sets this on their own form/iu)
    ).toBeTruthy();
  });

  // One Save for the section, so the flag rides the programs endpoint. A
  // second writer here would mean a second button (#491).
  it("saves the flag and the program set through one endpoint", async () => {
    updateProjectPrograms.mockResolvedValue({ id: PROJECT_ID, updated: true });
    getProjectPrograms.mockResolvedValue(programsRecord([PROGRAM_A]));
    renderWithQueryClient(panel("submitted"));
    const save = await enabledProgramsSave();

    fireEvent.click(screen.getByRole("checkbox", { name: "Team is full" }));
    fireEvent.click(save);

    await waitFor(() =>
      expect(updateProjectPrograms).toHaveBeenCalledWith({
        data: {
          id: PROJECT_ID,
          programIds: [PROGRAM_A],
          acceptingApplicants: false,
          teamsSupported: 1,
        },
      })
    );
  });
});

describe("StaffProjectPanel transition dialog across a project change", () => {
  it("closes the dialog and posts nothing stale when the project id changes", async () => {
    // Without the key the dialog opened for the first project stays open
    // across the rerender, and Confirm posts its target status with the
    // second project's id.
    const view = renderPanel("submitted");
    fireEvent.click(screen.getByTitle(/^Move to Approved\./u));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy()
    );
    fireEvent.change(screen.getByLabelText("Comment (optional)"), {
      target: { value: "Looks good" },
    });

    view.rerender(panel("draft", "00000000-0000-0000-0000-0000000000p2"));

    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(performTransition).not.toHaveBeenCalled();
    // The stepper now reflects the second project, so its dialog opens on a
    // fresh draft.
    fireEvent.click(screen.getByTitle(/^Move to Submitted\./u));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy()
    );
    expect(
      (screen.getByLabelText("Comment (optional)") as HTMLTextAreaElement).value
    ).toBe("");
  });
});

describe("StaffProjectPanel mentor across a project change", () => {
  it("drops the previous project's drafts and disables Save while the next record loads", async () => {
    getProjectMentorship.mockResolvedValueOnce({
      mentorEmail: "first@x.test",
      mentorName: null,
    });
    const view = renderPanel("submitted");
    expect((await loadedMentorInput()).value).toBe("first@x.test");

    getProjectMentorship.mockReturnValueOnce(new Promise(() => undefined));
    view.rerender(panel("submitted", "00000000-0000-0000-0000-0000000000p2"));

    const input = screen.getByLabelText("Mentor email") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(
      screen
        .getByRole("button", { name: "Save mentor" })
        .hasAttribute("disabled")
    ).toBe(true);
  });
});

/** Lets a `setQueryData` notification reach the sections and render. */
function settle() {
  return act(() => new Promise((resolve) => setTimeout(resolve, 10)));
}

describe("StaffProjectPanel drafts under a query data change", () => {
  // Nothing in the app changes these queries' data without a save, since
  // they never refetch on their own; `setQueryData` stands in for anything
  // that would. The Programs and Mentor tests also assert a part of the
  // section that reads the data rather than the draft, so a rerender is
  // known to have happened.
  it("keeps the Programs and teams draft", async () => {
    const { queryClient } = renderPanel("submitted");
    await enabledProgramsSave();
    const teams = screen.getByLabelText("Teams supported") as HTMLInputElement;
    fireEvent.change(teams, { target: { value: "3" } });

    queryClient.setQueryData(
      staffProjectKeys.programs(PROJECT_ID),
      programsRecord([PROGRAM_A, PROGRAM_B], { teamsSupported: 1 })
    );
    await settle();

    // The warning reads the saved values, so it moved with the data...
    expect(screen.getByText(/runs in 2 programs/u)).toBeTruthy();
    // ...and the draft did not.
    expect(teams.value).toBe("3");
  });

  it("keeps the Categories draft", async () => {
    const { queryClient } = renderPanel("submitted");
    const save = screen.getByRole("button", { name: "Save categories" });
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
    const box = screen.getByRole("checkbox", {
      name: "Robotics",
    }) as HTMLInputElement;
    fireEvent.click(box);
    expect(box.checked).toBe(true);

    queryClient.setQueryData(staffProjectKeys.categories(PROJECT_ID), [
      "33333333-3333-4333-8333-333333333333",
    ]);
    await settle();

    expect(box.checked).toBe(true);
  });

  it("keeps the Mentor draft", async () => {
    const { queryClient } = renderPanel("submitted");
    const input = await loadedMentorInput();
    fireEvent.change(input, { target: { value: "typed@x.test" } });

    queryClient.setQueryData(staffProjectKeys.mentorship(PROJECT_ID), {
      mentorEmail: "colleague@x.test",
      mentorName: null,
    });
    await settle();

    // The summary reads the saved record, so it moved with the data...
    expect(screen.getByText("colleague@x.test")).toBeTruthy();
    // ...and the draft did not.
    expect(input.value).toBe("typed@x.test");
  });
});

describe("StaffProjectPanel late answers across a project change", () => {
  it("never shows the previous project's programs, even with the panel unkeyed", async () => {
    // Rendered without the route's `key`, so nothing remounts: only the
    // query key, which names the project, keeps A's answer out of B.
    const first = deferred<ReturnType<typeof programsRecord>>();
    const second = deferred<ReturnType<typeof programsRecord>>();
    getProjectPrograms.mockImplementation(({ data }) =>
      data.projectId === PROJECT_ID ? first.promise : second.promise
    );
    const unkeyed = (id: string) => (
      <StaffProjectPanel
        canDuplicate={false}
        copies={[]}
        onChanged={() => Promise.resolve()}
        project={project("submitted", id)}
        proposerIsNew={null}
        viewerIsOwner={false}
      />
    );
    const next = "00000000-0000-0000-0000-0000000000p2";
    const view = renderWithQueryClient(unkeyed(PROJECT_ID));
    view.rerender(unkeyed(next));

    first.resolve(programsRecord([], { teamsSupported: 7 }));
    await settle();
    const teams = screen.getByLabelText("Teams supported") as HTMLInputElement;
    expect(teams.value).not.toBe("7");
    expect(
      screen
        .getByRole("button", { name: "Save programs and teams" })
        .hasAttribute("disabled")
    ).toBe(true);

    second.resolve(programsRecord([], { teamsSupported: 2 }));
    await waitFor(() => expect(teams.value).toBe("2"));
  });
});

describe("StaffProjectPanel on a revisit", () => {
  it("seeds the draft from a fresh read, not from the previous visit's cache", async () => {
    getProjectMentorship.mockResolvedValue({
      mentorEmail: "before@x.test",
      mentorName: null,
    });
    const view = renderPanel("submitted");
    expect((await loadedMentorInput()).value).toBe("before@x.test");

    // A colleague's save while this tab is on another project.
    view.rerender(panel("submitted", "00000000-0000-0000-0000-0000000000p2"));
    await settle();
    getProjectMentorship.mockResolvedValue({
      mentorEmail: "after@x.test",
      mentorName: null,
    });
    view.rerender(panel("submitted"));

    expect((await loadedMentorInput()).value).toBe("after@x.test");
  });
});

describe("StaffProjectPanel edit log on a revisit", () => {
  it("reads the log again even inside the client's 30-second window", async () => {
    const view = renderPanel("submitted");
    // The app client's default, which the test client leaves at zero.
    view.queryClient.setDefaultOptions({
      queries: { retry: false, staleTime: 30_000 },
    });
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(1));

    // Away to another project and straight back, as after an edit-page save.
    view.rerender(panel("submitted", "00000000-0000-0000-0000-0000000000p2"));
    await settle();
    view.rerender(panel("submitted"));

    await waitFor(() =>
      expect(
        listProjectEditLog.mock.calls.filter(
          ([arg]) => arg.data.id === PROJECT_ID
        )
      ).toHaveLength(2)
    );
  });
});

describe("StaffProjectPanel refetches after a save", () => {
  it("says the save landed when only the reread after it failed, and still refreshes the page", async () => {
    const onChanged = vi.fn(() => Promise.resolve());
    renderWithQueryClient(
      <StaffProjectPanel
        canDuplicate={false}
        copies={[]}
        onChanged={onChanged}
        project={project("submitted")}
        proposerIsNew={null}
        viewerIsOwner={false}
      />
    );
    await loadedMentorInput();
    getProjectMentorship.mockRejectedValueOnce(new Error("down"));
    // The same empty address: no confirm opens, and the save goes straight out.
    fireEvent.click(screen.getByRole("button", { name: "Save mentor" }));

    expect(await screen.findByText(SAVED_BUT_NOT_RELOADED)).toBeTruthy();
    // Not the load failure, which would claim nothing was saved.
    expect(screen.queryByText("down")).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("says the proposer save landed when only the reread after it failed", async () => {
    renderPanel("submitted");
    const save = (await screen.findByRole("button", {
      name: "Save proposer",
    })) as HTMLButtonElement;
    getProposerForEdit.mockRejectedValueOnce(new Error("down"));
    // The mark alone mails nobody, so no confirm stands in the way.
    fireEvent.click(screen.getByRole("checkbox", { name: "Student proposed" }));
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);

    expect(await screen.findByText(SAVED_BUT_NOT_RELOADED)).toBeTruthy();
  });

  it("reads the edit log again after a Programs and teams save", async () => {
    updateProjectPrograms.mockResolvedValue({ id: PROJECT_ID, updated: true });
    renderPanel("submitted");
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(1));
    fireEvent.click(await enabledProgramsSave());

    await waitFor(() => expect(getProjectPrograms).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(2));
  });

  it("reads the edit log again after a Categories save", async () => {
    renderPanel("submitted");
    const save = screen.getByRole("button", { name: "Save categories" });
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(1));
    fireEvent.click(save);

    await waitFor(() => expect(listProjectCategories).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(2));
  });

  it("reads the edit log again after a Mentor save", async () => {
    renderPanel("submitted");
    await loadedMentorInput();
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(1));
    // The same empty address: no confirm opens, and the save goes straight out.
    fireEvent.click(screen.getByRole("button", { name: "Save mentor" }));

    await waitFor(() => expect(getProjectMentorship).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(2));
  });

  it("reads the proposer and the edit log again after a Proposer save", async () => {
    renderPanel("submitted");
    const save = (await screen.findByRole("button", {
      name: "Save proposer",
    })) as HTMLButtonElement;
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(1));
    // The mark alone mails nobody, so no confirm stands in the way.
    fireEvent.click(screen.getByRole("checkbox", { name: "Student proposed" }));
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);

    await waitFor(() => expect(getProposerForEdit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(listProjectEditLog).toHaveBeenCalledTimes(2));
  });
});

/**
 * The panel's half of #616: the action's answer says whether it started the
 * summary refresh, and only then is the Social preview section told to wait.
 * `social-preview-section.test.tsx` covers the wait itself.
 */
describe("StaffProjectPanel tells the Social preview section to wait", () => {
  const UNWRITTEN = {
    isManual: false,
    automaticEnabled: true,
    current: false,
    refreshable: false,
    summary: null,
    summaryAttempt: null,
    updatedAt: null,
  };

  async function confirmMove(
    from: string,
    to: string,
    onChanged: () => Promise<void> = () => Promise.resolve()
  ) {
    renderWithQueryClient(
      <StaffProjectPanel
        canDuplicate={false}
        copies={[]}
        onChanged={onChanged}
        project={project(from)}
        proposerIsNew={null}
        viewerIsOwner={false}
      />
    );
    await screen.findByLabelText("Social summary");
    fireEvent.click(screen.getByTitle(new RegExp(`^Move to ${to}\\.`, "u")));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
  }

  it("after a publish, without reloading anything else", async () => {
    getSocialSummary.mockResolvedValueOnce(UNWRITTEN);
    performTransition.mockResolvedValueOnce({
      id: PROJECT_ID,
      status: "published",
      refreshStartedAt: new Date(),
    });
    const onChanged = vi.fn(() => Promise.resolve());
    await confirmMove("approved", "Published", onChanged);

    expect(
      await screen.findByText(/now that the project is published/u)
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Social summary") as HTMLTextAreaElement).disabled
    ).toBe(true);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("not after a transition that started no refresh", async () => {
    getSocialSummary.mockResolvedValueOnce(UNWRITTEN);
    performTransition.mockResolvedValueOnce({
      id: PROJECT_ID,
      status: "published",
      refreshStartedAt: null,
    });
    await confirmMove("approved", "Published");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(performTransition).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Writing the summary/u)).toBeNull();
  });

  it("after an archive, which says the project changed", async () => {
    getSocialSummary.mockResolvedValueOnce({ ...UNWRITTEN, refreshable: true });
    performTransition.mockResolvedValueOnce({
      id: PROJECT_ID,
      status: "archived",
      refreshStartedAt: new Date(),
    });
    await confirmMove("published", "Archived");

    expect(
      await screen.findByText(/now that the project changed/u)
    ).toBeTruthy();
  });

  it("after a restore, which says the project changed", async () => {
    getSocialSummary.mockResolvedValueOnce({ ...UNWRITTEN, refreshable: true });
    restoreProject.mockResolvedValueOnce({
      id: PROJECT_ID,
      refreshStartedAt: new Date(),
    });
    renderWithQueryClient(
      <StaffProjectPanel
        canDuplicate={false}
        copies={[]}
        onChanged={() => Promise.resolve()}
        project={{ ...project("published"), deletedAt: new Date() }}
        proposerIsNew={null}
        viewerIsOwner={false}
      />
    );
    await screen.findByLabelText("Social summary");
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    const confirm = await screen.findByRole("alertdialog", {
      name: "Restore this project?",
    });
    fireEvent.click(within(confirm).getByRole("button", { name: "Restore" }));

    expect(
      await screen.findByText(/now that the project changed/u)
    ).toBeTruthy();
  });
});
