import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useCursorPagination } from "./use-cursor-pagination";

describe("useCursorPagination", () => {
  it("truncates forward cursor history when navigating Previous then Next", () => {
    const { result } = renderHook(() => useCursorPagination(15));

    expect(result.current.page).toBe(1);
    expect(result.current.cursor).toBe("");

    // Load page 1 -> nextCursor = c1
    act(() => {
      result.current.setPageInfo(true, "c1");
    });
    act(() => {
      result.current.goNext();
    });
    expect(result.current.page).toBe(2);
    expect(result.current.cursor).toBe("c1");

    // Go back to page 1
    act(() => {
      result.current.goPrevious();
    });
    expect(result.current.page).toBe(1);
    expect(result.current.cursor).toBe("");

    // Re-advance to page 2 (fresh cursor c1b)
    act(() => {
      result.current.setPageInfo(true, "c1b");
    });
    act(() => {
      result.current.goNext();
    });
    expect(result.current.page).toBe(2);
    expect(result.current.cursor).toBe("c1b");

    // Advance to page 3 — must use c2, NOT a stale duplicate of c1
    act(() => {
      result.current.setPageInfo(true, "c2");
    });
    act(() => {
      result.current.goNext();
    });
    expect(result.current.page).toBe(3);
    expect(result.current.cursor).toBe("c2");
  });

  it("resets page, history, and updates limit on resetPagination", () => {
    const { result } = renderHook(() => useCursorPagination(15));

    act(() => {
      result.current.setPageInfo(true, "c1");
    });
    act(() => {
      result.current.goNext();
    });
    expect(result.current.page).toBe(2);

    act(() => {
      result.current.resetPagination(25);
    });
    expect(result.current.page).toBe(1);
    expect(result.current.cursor).toBe("");
    expect(result.current.limit).toBe(25);
    expect(result.current.hasNext).toBe(false);
    expect(result.current.nextCursor).toBeNull();
  });
});
