// @vitest-environment jsdom
import {
  focusManager,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { installResizeObserver } from "./radix-jsdom";

let session: { user: { id: string } } | null = null;
let unread = 2;
// A test that needs its own rows sets these; the rest read the default row.
let rows: Record<string, unknown>[] | null = null;

vi.mock("#/server/notifications", () => ({
  getMyNotifications: vi.fn(() =>
    Promise.resolve({
      count: unread,
      rows: rows ?? [
        {
          createdAt: "2026-09-01T12:00:00Z",
          id: "n1",
          link: null,
          message: "m",
          read: unread === 0,
          title: "Your hold is ready",
          type: "hold",
        },
      ],
    })
  ),
  markAllRead: vi.fn(() => Promise.resolve({ ok: true })),
  markRead: vi.fn(() => {
    unread = 0;
    return Promise.resolve({ ok: true });
  }),
}));

// The bell reads after each client navigation, which it hears as the
// router's `onResolved`. `navigate()` below fires it for every subscriber.
const resolvedListeners = new Set<() => void>();
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useRouter: () => ({
    subscribe: (_event: "onResolved", listener: () => void) => {
      resolvedListeners.add(listener);
      return () => resolvedListeners.delete(listener);
    },
  }),
}));

vi.mock("#/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: session, isPending: false }) },
}));

import { NotificationBell } from "#/components/notification-bell";
import { getMyNotifications, markRead } from "#/server/notifications";

const mockedRead = vi.mocked(getMyNotifications);

beforeAll(() => {
  installResizeObserver();
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn();
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  focusManager.setFocused(undefined);
  session = null;
  unread = 2;
  rows = null;
  resolvedListeners.clear();
});

function navigate() {
  act(() => {
    for (const listener of resolvedListeners) {
      listener();
    }
  });
}

// The header's two rows, one per breakpoint: CSS hides one, both mount.
function twoBells(qc: QueryClient) {
  return (
    <QueryClientProvider client={qc}>
      <NotificationBell />
      <NotificationBell />
    </QueryClientProvider>
  );
}

function renderTwoBells() {
  const qc = new QueryClient();
  const view = render(twoBells(qc));
  return { rerenderTwoBells: () => view.rerender(twoBells(qc)) };
}

function bells() {
  return screen.getAllByRole("button", { name: /^Notifications/u });
}

async function settledOnMount() {
  await waitFor(() => {
    for (const bell of bells()) {
      expect(bell.textContent).toBe("2");
    }
  });
}

describe("NotificationBell, mounted twice", () => {
  it("makes one read on mount", async () => {
    session = { user: { id: "u1" } };
    renderTwoBells();
    await settledOnMount();
    expect(mockedRead).toHaveBeenCalledTimes(1);
  });

  it("makes no read on a timer while the tab stays on one page", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    session = { user: { id: "u1" } };
    renderTwoBells();
    await settledOnMount();

    await act(async () => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockedRead).toHaveBeenCalledTimes(1);
  });

  it("makes one read after a navigation once the last read is 30 s old", async () => {
    // Only the clock is faked, so waitFor keeps its real setTimeout.
    vi.useFakeTimers({ toFake: ["Date"] });
    session = { user: { id: "u1" } };
    renderTwoBells();
    await settledOnMount();

    // Fresh: a navigation straight after the mount's read reads nothing.
    navigate();
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockedRead).toHaveBeenCalledTimes(1);

    // Both bells hear it, and the two subscriptions make one read.
    vi.setSystemTime(Date.now() + 31_000);
    navigate();
    await waitFor(() => expect(mockedRead).toHaveBeenCalledTimes(2));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockedRead).toHaveBeenCalledTimes(2);
  });

  it("makes one read when the window regains focus", async () => {
    session = { user: { id: "u1" } };
    renderTwoBells();
    await settledOnMount();
    expect(mockedRead).toHaveBeenCalledTimes(1);

    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(mockedRead).toHaveBeenCalledTimes(2));
    // A second focus-driven read would land here if each bell refetched.
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockedRead).toHaveBeenCalledTimes(2);
  });

  it("clears the count in both bells after one mark-read, with one read", async () => {
    session = { user: { id: "u1" } };
    renderTwoBells();
    await settledOnMount();

    // Opening the popover refreshes it, as it did before.
    fireEvent.click(bells()[0]);
    await waitFor(() => expect(mockedRead).toHaveBeenCalledTimes(2));
    const row = await screen.findByRole("button", {
      name: /Your hold is ready/u,
    });
    await waitFor(() => expect(row.hasAttribute("disabled")).toBe(false));

    fireEvent.click(row);
    await waitFor(() => {
      for (const bell of bells()) {
        expect(bell.textContent).toBe("");
      }
    });
    expect(vi.mocked(markRead)).toHaveBeenCalledTimes(1);
    expect(mockedRead).toHaveBeenCalledTimes(3);
  });

  it("never shows one user's notifications to the next in the same tab", async () => {
    session = { user: { id: "u1" } };
    const { rerenderTwoBells } = renderTwoBells();
    await settledOnMount();

    // u1's session ends without a reload and u2 signs in on the client. u2's
    // read never answers, so anything the bells show is u1's cache.
    const pending = () => new Promise<never>(() => undefined);
    mockedRead.mockImplementationOnce(pending);
    session = { user: { id: "u2" } };
    rerenderTwoBells();

    await waitFor(() => expect(mockedRead).toHaveBeenCalledTimes(2));
    for (const bell of bells()) {
      expect(bell.textContent).toBe("");
    }
  });

  it("clears the count, without a redirect, when the server has ended the session", async () => {
    // `requireUser` refuses with a redirect, and the router's query
    // integration navigates on any redirect that reaches the query cache's
    // `onError`, so the next read would carry a tab mid-edit to /sign-in.
    const onError = vi.fn();
    const qc = new QueryClient({ queryCache: new QueryCache({ onError }) });
    session = { user: { id: "u1" } };
    render(twoBells(qc));
    await settledOnMount();

    mockedRead.mockRejectedValueOnce(redirect({ to: "/sign-in" }));
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ["notifications"] });
    });

    await waitFor(() => {
      for (const bell of bells()) {
        expect(bell.textContent).toBe("");
      }
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it("names a single-digit count as its badge shows it", async () => {
    session = { user: { id: "u1" } };
    renderTwoBells();
    await settledOnMount();
    const named = screen.getAllByRole("button", {
      name: "Notifications, 2 unread",
    });
    expect(named).toHaveLength(2);
    for (const bell of named) {
      expect(bell.textContent).toBe("2");
    }
  });

  it("names the count its badge shows, and none once read", async () => {
    unread = 12;
    session = { user: { id: "u1" } };
    renderTwoBells();
    await waitFor(() => {
      for (const bell of bells()) {
        expect(bell.textContent).toBe("9+");
      }
    });
    expect(
      screen.getAllByRole("button", { name: "Notifications, 9+ unread" })
    ).toHaveLength(2);

    unread = 0;
    fireEvent.click(bells()[0]);
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Notifications" })
      ).toHaveLength(2)
    );
  });

  it("makes no request for a signed-out viewer", async () => {
    renderTwoBells();
    await act(async () => {
      await Promise.resolve();
    });
    expect(bells()).toHaveLength(2);
    expect(mockedRead).not.toHaveBeenCalled();
  });
});

describe("NotificationBell, a notice's row (#957)", () => {
  const notice = (over: Record<string, unknown>) => ({
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    id: "n1",
    link: null,
    message: "",
    read: false,
    title: "Reserved: Oculus Quest 3",
    type: "inventory_request_approved",
    ...over,
  });

  async function openedRow(name: RegExp) {
    session = { user: { id: "u1" } };
    renderTwoBells();
    await settledOnMount();
    fireEvent.click(bells()[0]);
    return screen.findByRole("button", { name });
  }

  it("shows the message under the title, one line per paragraph, and the time in day words", async () => {
    rows = [notice({ message: "Pick up on Oct 28.\n\n\nWhere: KEC 1148\n" })];
    const row = await openedRow(/Reserved: Oculus Quest 3/u);

    expect(row.textContent).toContain("Pick up on Oct 28.\nWhere: KEC 1148");
    await waitFor(() =>
      expect(row.querySelector("time")?.textContent).toMatch(
        /^Today, \d{1,2}:\d{2} (?:AM|PM)$/u
      )
    );
  });

  it("gives an empty message no line", async () => {
    rows = [notice({ message: "  \n " })];
    const row = await openedRow(/Reserved: Oculus Quest 3/u);
    const time = row.querySelector("time")?.textContent ?? "";

    expect(row.textContent).toBe(`Reserved: Oculus Quest 3${time}`);
  });

  it("keeps the whole message in the accessible name past the two-line clamp", async () => {
    const long = `${"Long staff comment. ".repeat(40)}The end.`;
    rows = [
      notice({
        message: long,
        title: "New comment on 'Bees'",
        type: "comment",
      }),
    ];

    expect(
      await openedRow(/New comment on 'Bees'Long staff comment\. .*The end\./u)
    ).toBeTruthy();
  });

  it("draws the type's icon, and the bell for a type this build does not know", async () => {
    rows = [
      notice({ id: "n1", title: "Comment row", type: "comment" }),
      notice({
        id: "n2",
        title: "Future row",
        type: "a_type_from_a_later_deploy",
      }),
    ];
    const comment = await openedRow(/Comment row/u);
    const future = screen.getByRole("button", { name: /Future row/u });

    expect(comment.querySelector("svg.lucide-message-square")).not.toBeNull();
    expect(future.querySelector("svg.lucide-bell")).not.toBeNull();
  });
});
