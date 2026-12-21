// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Partial, as QUIRKS says a route module under test needs: the Start plugin
// injects its own router imports into the file.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    params,
    target,
  }: {
    children: React.ReactNode;
    params: { projectId: string };
    target?: string;
  }) => (
    <a href={`/projects/${params.projectId}`} target={target}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useRouter: () => ({ clearCache: vi.fn() }),
}));
vi.mock("#/server/projects-queries", () => ({ getProject: vi.fn() }));
vi.mock("#/components/project-form", () => ({ ProjectForm: () => null }));

import type { ProjectReruns, RerunProject } from "#/lib/project-reruns";
import { Route } from "#/routes/_authed/projects/$projectId/edit";

const ORIGINAL: RerunProject = {
  archivedAt: null,
  id: "00000000-0000-4000-8000-0000000000a1",
  publishedAt: null,
  softDeleted: false,
  status: "archived",
  title: "Fish ladder telemetry",
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function renderEditPage(status: string, reruns: ProjectReruns) {
  vi.spyOn(Route, "useLoaderData").mockReturnValue({
    project: { id: "p", requiresNdaIp: false, status, title: "P" },
    reruns,
    viewerIsStaff: false,
  } as never);
  const EditProject = Route.options.component as (() => React.ReactNode) & {
    preload?: () => Promise<void>;
  };
  await EditProject.preload?.();
  render(<EditProject />);
}

const NOTE = /This draft is a copy of last time's project/u;

describe("the note on a copy's edit form (#489)", () => {
  it("says what to update, and opens the original beside the form", async () => {
    await renderEditPage("draft", {
      copies: [],
      isCopy: true,
      original: ORIGINAL,
    });
    expect((await screen.findByRole("note")).textContent).toMatch(NOTE);
    const link = screen.getByRole("link", {
      name: "Open the original project",
    });
    expect(link.getAttribute("href")).toBe(`/projects/${ORIGINAL.id}`);
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("stays without the link when the viewer may not see the original", async () => {
    await renderEditPage("draft", {
      copies: [],
      isCopy: true,
      original: null,
    });
    expect((await screen.findByRole("note")).textContent).toMatch(NOTE);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each([
    ["a copy already handed to staff", "submitted", true],
    ["a draft that is no copy", "draft", false],
  ])("is absent on %s", async (_name, status, isCopy) => {
    await renderEditPage(status, { copies: [], isCopy, original: null });
    await screen.findByRole("heading", { name: "Edit project" });
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});
