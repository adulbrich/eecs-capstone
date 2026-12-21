// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { clearCache, duplicateProject, latestLocation, navigate, toast } =
  vi.hoisted(() => ({
    clearCache: vi.fn(),
    duplicateProject: vi.fn(),
    latestLocation: { pathname: "" },
    navigate: vi.fn(() => Promise.resolve()),
    toast: { success: vi.fn(), warning: vi.fn() },
  }));
vi.mock("#/server/projects", () => ({ duplicateProject }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
  }: {
    children: React.ReactNode;
    params: { projectId: string };
  }) => <a href={`/projects/${params.projectId}`}>{children}</a>,
  useRouter: () => ({ clearCache, latestLocation, navigate }),
}));

import { DuplicateProjectButton } from "#/components/duplicate-project-button";
import type { RerunProject } from "#/lib/project-reruns";

const ID = "00000000-0000-4000-8000-000000000001";
const COPY_ID = "00000000-0000-4000-8000-000000000002";
const COPY: RerunProject = {
  archivedAt: null,
  id: COPY_ID,
  publishedAt: null,
  softDeleted: false,
  status: "draft",
  title: "Fish ladder telemetry",
};

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
});

beforeEach(() => {
  latestLocation.pathname = `/projects/${ID}`;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  duplicateProject.mockReset();
});

function openDialog(
  props: Partial<Parameters<typeof DuplicateProjectButton>[0]> = {}
) {
  render(
    <DuplicateProjectButton
      copies={[]}
      projectId={ID}
      variant="outline"
      viewerIsStaff={false}
      {...props}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "Duplicate as draft" }));
}

function confirmButton() {
  return screen.getByRole("button", { name: "Duplicate" });
}

describe("DuplicateProjectButton", () => {
  it("says what is copied and what is not", () => {
    openDialog();
    const dialog = screen.getByRole("dialog", {
      name: "Duplicate as a new draft?",
    });
    expect(dialog.textContent).toContain(
      "The text, image, categories and programs are copied. The mentor, sponsorship, private notes and comments are not."
    );
    expect(screen.queryByText("Already duplicated")).toBeNull();
  });

  it("names the copies that exist, and still allows another", async () => {
    duplicateProject.mockResolvedValue({ id: "new", imageFailed: false });
    openDialog({ copies: [COPY] });
    expect(screen.getByText("Already duplicated")).toBeDefined();
    expect(
      screen.getByRole("link", { name: COPY.title }).getAttribute("href")
    ).toBe(`/projects/${COPY_ID}`);
    expect(screen.getByText("Draft")).toBeDefined();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(duplicateProject).toHaveBeenCalledTimes(1));
  });

  it.each([
    [false, "/projects/$projectId/edit"],
    [true, "/projects/$projectId"],
  ])(
    "lands on the draft, then drops the original's cached page (staff: %s)",
    async (viewerIsStaff, to) => {
      duplicateProject.mockResolvedValue({ id: COPY_ID, imageFailed: false });
      openDialog({ viewerIsStaff });
      fireEvent.click(confirmButton());
      await waitFor(() => expect(clearCache).toHaveBeenCalledTimes(1));
      expect(navigate).toHaveBeenCalledWith({
        params: { projectId: COPY_ID },
        to,
      });
      expect(toast.success).toHaveBeenCalledWith("Draft created.");
      // `clearCache` cannot drop the page on screen, so it runs after leaving.
      expect(navigate.mock.invocationCallOrder[0]).toBeLessThan(
        clearCache.mock.invocationCallOrder[0]
      );
      const [{ filter }] = clearCache.mock.calls[0];
      const page = { routeId: "/_public/projects/$projectId" };
      expect(filter({ ...page, params: { projectId: ID } })).toBe(true);
      expect(filter({ ...page, params: { projectId: COPY_ID } })).toBe(false);
    }
  );

  it("creates one draft on a double click", async () => {
    let answer: (value: unknown) => void = () => undefined;
    duplicateProject.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    openDialog();
    const button = confirmButton();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(duplicateProject).toHaveBeenCalledTimes(1);
    // Nor does Escape close it out from under the write.
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(
      screen.getByRole("button", { name: "Duplicating..." })
    ).toBeDefined();
    answer({ id: COPY_ID, imageFailed: false });
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
  });

  // The next page is still loading in both, so this one is still mounted.
  it.each([
    ["before confirming", true],
    ["while it was working", false],
  ])("does not pull back someone who left %s", async (_name, leftFirst) => {
    let answer: (value: unknown) => void = () => undefined;
    duplicateProject.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    openDialog();
    if (leftFirst) {
      latestLocation.pathname = "/projects";
    }
    fireEvent.click(confirmButton());
    latestLocation.pathname = "/projects";
    answer({ id: COPY_ID, imageFailed: false });
    await waitFor(() => expect(clearCache).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith("Draft created.");
    expect(navigate).not.toHaveBeenCalled();
    // Left open, the dialog would offer a second draft.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so when the image could not be copied", async () => {
    duplicateProject.mockResolvedValue({ id: COPY_ID, imageFailed: true });
    openDialog();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(toast.warning.mock.calls[0][0]).toContain(
      "Draft created without the image"
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("keeps a refusal in the dialog, and drops it on the next open", async () => {
    duplicateProject.mockRejectedValue(
      new Error("Only a published or archived project can be duplicated.")
    );
    openDialog();
    fireEvent.click(confirmButton());
    expect(
      await screen.findByText(
        "Only a published or archived project can be duplicated."
      )
    ).toBeDefined();
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate as draft" }));
    expect(screen.queryByText(/Only a published/u)).toBeNull();
  });
});

describe("the staff email skip", () => {
  const address = "proposer@example.com";

  it("names the recipient, and sends the unchecked box", async () => {
    duplicateProject.mockResolvedValue({ id: COPY_ID, imageFailed: false });
    openDialog({ emailAddress: address, viewerIsStaff: true });
    fireEvent.click(screen.getByRole("checkbox", { name: `Email ${address}` }));
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(duplicateProject).toHaveBeenCalledWith({
        data: { id: ID, sendEmail: false },
      })
    );
  });

  it("is checked again after a Cancel", () => {
    openDialog({ emailAddress: address, viewerIsStaff: true });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate as draft" }));
    expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe(
      "true"
    );
  });

  it("is left out when nobody would be emailed", () => {
    openDialog({ viewerIsStaff: true });
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
