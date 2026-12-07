// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useCannedDrafts } from "#/components/rubric-test/use-canned-drafts";
import { MAX_CANNED_COMMENTS } from "#/lib/canned-comments";

afterEach(cleanup);

describe("useCannedDrafts", () => {
  it("lands a late set without undoing another rubric's edits", () => {
    const { rerender, result } = renderHook(
      ({ name }) => useCannedDrafts(name),
      { initialProps: { name: "Lab 3" } }
    );
    // Generate captures this render's setter, then answers later.
    const lateSetter = result.current.setDraft;

    rerender({ name: "Peer Review" });
    act(() =>
      result.current.setDraft({ accepted: true, comments: { c1: ["Vague."] } })
    );
    rerender({ name: "Lab 3" });
    act(() =>
      lateSetter({ accepted: false, comments: { c2: ["No hardware."] } })
    );

    expect(result.current.draft?.comments).toEqual({ c2: ["No hardware."] });
    rerender({ name: "Peer Review" });
    expect(result.current.draft?.comments).toEqual({ c1: ["Vague."] });
    expect(result.current.savedCount).toBe(2);
  });

  it("adds own words once, keeping the set accepted", () => {
    const { result } = renderHook(() => useCannedDrafts("Lab 3"));
    act(() => result.current.adder("c1", " Names  no inputs. ")?.());
    expect(result.current.draft).toEqual({
      accepted: true,
      comments: { c1: ["Names no inputs."] },
    });
    expect(result.current.adder("c1", "Names no inputs.")).toBeNull();
  });

  it("offers no add to a criterion at the comment cap", () => {
    const { result } = renderHook(() => useCannedDrafts("Lab 3"));
    act(() =>
      result.current.setDraft({
        accepted: true,
        comments: {
          c1: Array.from(
            { length: MAX_CANNED_COMMENTS },
            (_, i) => `Miss ${i}.`
          ),
        },
      })
    );
    expect(result.current.adder("c1", "One more.")).toBeNull();
    expect(result.current.adder("c2", "One more.")).not.toBeNull();
  });

  it("keeps a rubric named for an Object property", () => {
    const { result } = renderHook(() => useCannedDrafts("constructor"));
    expect(result.current.draft).toBeNull();
    expect(result.current.savedCount).toBe(0);
    act(() => result.current.adder("c1", "Vague.")?.());
    expect(result.current.draft?.comments).toEqual({ c1: ["Vague."] });
  });
});
