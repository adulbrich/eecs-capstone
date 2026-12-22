// @vitest-environment jsdom
import type { AnyRoute } from "@tanstack/react-router";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const getSession = vi.fn<() => Promise<{ user: { id: string } } | null>>();
vi.mock("#/lib/auth-guards", () => ({ getSession: () => getSession() }));

import { brand } from "#/lib/brand";
import { Route as HomeRoute } from "#/routes/_public/index";

const MOVED = "The project portal has moved here.";

/**
 * The real home route under a bare root, so its search schema, its loader and
 * its navigation are the ones under test. `entries` is the tab's history, the
 * last one showing.
 */
async function open(...entries: string[]) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const home = HomeRoute.update({
    id: "/",
    path: "/",
    getParentRoute: () => root,
  } as never) as AnyRoute;
  const stub = (path: string): AnyRoute =>
    createRoute({
      getParentRoute: () => root,
      path,
      component: () => <p>{path}</p>,
    });
  const router = createRouter({
    routeTree: root.addChildren([
      home,
      stub("/privacy"),
      stub("/sign-in"),
      stub("/my/projects"),
    ]),
    history: createMemoryHistory({ initialEntries: entries }),
  });
  render(<RouterProvider router={router as never} />);
  await screen.findByRole("heading", { level: 1 });
  return router;
}

// The route's component is a lazy chunk, and the first render would spend its
// wait importing it: over a second on a loaded machine.
beforeAll(async () => {
  await HomeRoute.options.component?.preload?.();
}, 30_000);

beforeEach(() => {
  getSession.mockReset().mockResolvedValue(null);
  vi.stubGlobal("scrollTo", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the moved-portal card on the home page", () => {
  it("tells a visitor from the old portal which address to sign in with", async () => {
    await open("/?from=old-portal");
    expect(screen.getByRole("note").textContent).toBe(
      `${MOVED}Sign in with the same email address you used before to find your projects.Missing one? Contact capstone staff at ${brand.supportEmail}.Sign in`
    );
    // Straight to their projects once signed in, not back to this page.
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href")
    ).toBe("/sign-in?redirect=%2Fmy%2Fprojects");
    expect(
      screen
        .getByRole("link", { name: brand.supportEmail })
        .getAttribute("href")
    ).toBe(`mailto:${brand.supportEmail}`);
  });

  it("offers a signed-in visitor their projects instead of a sign-in", async () => {
    getSession.mockResolvedValue({ user: { id: "u1" } });
    await open("/?from=old-portal");
    const note = screen.getByRole("note");
    expect(note.textContent).toContain(MOVED);
    expect(note.textContent).toContain("Missing one?");
    expect(note.textContent).not.toMatch(/sign in/iu);
    expect(
      screen.getByRole("link", { name: "My Projects" }).getAttribute("href")
    ).toBe("/my/projects");
  });

  it("still renders the page when the session cannot be read", async () => {
    getSession.mockRejectedValue(new Error("no database"));
    await open("/?from=old-portal");
    expect(screen.getByRole("link", { name: "Sign in" })).toBeTruthy();
  });

  it.each([
    "/",
    "/?from=somewhere-else",
    "/?from=",
    "/?from=1",
    '/?from=["old-portal"]',
    "/?from=old-portal&from=old-portal",
  ])("shows the plain page, and reads no session, at %s", async (entry) => {
    await open(entry);
    expect(screen.queryByRole("note")).toBeNull();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("dismisses into the same history entry, keeping any other parameter", async () => {
    const router = await open("/privacy", "/?from=old-portal&id=42");
    expect(router.history.length).toBe(2);

    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByRole("note")).toBeNull());
    expect(router.state.location.href).toBe("/?id=42");
    expect(router.history.length).toBe(2);

    router.history.back();
    await screen.findByText("/privacy");
  });
});
