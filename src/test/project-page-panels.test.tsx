// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

// Partial, as QUIRKS says a route module under test needs: the Start plugin
// injects its own router imports into the file.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: () => null,
  useRouter: () => ({ invalidate: vi.fn() }),
}));
vi.mock("#/server/projects-queries", () => ({ getProject: vi.fn() }));
vi.mock("#/components/bookmark-button", () => ({
  BookmarkButton: () => null,
}));
vi.mock("#/components/similar-projects", () => ({
  SimilarProjectsLayout: ({ children }: { children: React.ReactNode }) =>
    children,
}));

function Draft({ label }: { label: string }) {
  const [text, setText] = useState("");
  return (
    <input
      aria-label={label}
      onChange={(event) => setText(event.target.value)}
      value={text}
    />
  );
}
vi.mock("#/components/project-private-panel", () => ({
  ProjectPrivatePanel: () => <Draft label="Private panel" />,
}));
vi.mock("#/components/staff-project-panel", () => ({
  StaffProjectPanel: () => <Draft label="Staff panel" />,
}));

import { Route } from "#/routes/_public/projects/$projectId";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function pageData(id: string) {
  return {
    bookmarkCount: 0,
    canDuplicate: true,
    canEdit: true,
    history: [],
    project: {
      description: "",
      id,
      programs: [],
      status: "archived",
      title: id,
    },
    projectCategories: [],
    proposerIsNew: false,
    proposerPrompt: null,
    reruns: null,
    viewerIsOwner: false,
    viewerIsStaff: true,
  };
}

// The two panels are siblings, so one key for both would leave the first on
// the page for good (#489).
it("gives staff fresh panels, one of each, on the next project", async () => {
  const data = vi.spyOn(Route, "useLoaderData");
  const Page = Route.options.component as (() => React.ReactNode) & {
    preload?: () => Promise<void>;
  };
  await Page.preload?.();
  data.mockReturnValue(pageData("a") as never);
  const { rerender } = render(<Page />);
  for (const label of ["Private panel", "Staff panel"]) {
    fireEvent.change(await screen.findByLabelText(label), {
      target: { value: "typed on a" },
    });
  }

  data.mockReturnValue(pageData("b") as never);
  rerender(<Page />);
  expect(screen.getByRole("heading", { name: "b" })).toBeTruthy();
  for (const label of ["Private panel", "Staff panel"]) {
    expect(
      screen
        .getAllByLabelText<HTMLInputElement>(label)
        .map((input) => input.value)
    ).toEqual([""]);
  }
});
