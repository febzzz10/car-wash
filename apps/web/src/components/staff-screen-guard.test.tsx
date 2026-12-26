import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthUser } from "../types";
import { StaffScreenGuard } from "./staff-screen-guard";

const toastError = vi.fn();
const authState: { user: AuthUser | null } = { user: null };

vi.mock("../auth", () => ({
  useAuth: () => ({
    loading: false,
    user: authState.user,
  }),
}));

vi.mock("./toast", () => ({
  useToast: () => ({
    error: toastError,
    success: vi.fn(),
  }),
}));

const staffUser: AuthUser = {
  branchId: "branch-1",
  fullName: "Ravi Kumar",
  id: "user-staff-1",
  permissions: ["wash_jobs.create"],
  role: "STAFF",
  username: "ravi.k",
};

const adminUser: AuthUser = {
  branchId: "branch-1",
  fullName: "WashPro Admin",
  id: "user-admin-1",
  permissions: [],
  role: "ADMIN",
  username: "admin",
};

beforeEach(() => {
  authState.user = null;
  toastError.mockClear();
  document.documentElement.classList.remove("staff-screen-protected");
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.documentElement.classList.remove("staff-screen-protected");
});

describe("StaffScreenGuard", () => {
  it("does nothing for ADMIN users", () => {
    authState.user = adminUser;
    render(
      <div>
        <p data-testid="page-text">Sensitive report</p>
        <StaffScreenGuard />
      </div>,
    );

    expect(
      document.documentElement.classList.contains("staff-screen-protected"),
    ).toBe(false);
    expect(screen.queryByTestId("staff-watermark")).toBeNull();

    const keyEvent = new KeyboardEvent("keydown", {
      cancelable: true,
      ctrlKey: true,
      key: "p",
    });
    window.dispatchEvent(keyEvent);
    expect(keyEvent.defaultPrevented).toBe(false);

    const ctxEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    screen.getByTestId("page-text").dispatchEvent(ctxEvent);
    expect(ctxEvent.defaultPrevented).toBe(false);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("does nothing when logged out", () => {
    authState.user = null;
    render(<StaffScreenGuard />);

    expect(
      document.documentElement.classList.contains("staff-screen-protected"),
    ).toBe(false);
    expect(screen.queryByTestId("staff-watermark")).toBeNull();
  });

  it("adds protected class, renders staff watermark, and cleans up on unmount", () => {
    authState.user = staffUser;
    const { unmount } = render(<StaffScreenGuard />);

    expect(
      document.documentElement.classList.contains("staff-screen-protected"),
    ).toBe(true);
    const watermark = screen.getByTestId("staff-watermark");
    expect(watermark).toHaveTextContent("Ravi Kumar (ravi.k)");

    unmount();
    expect(
      document.documentElement.classList.contains("staff-screen-protected"),
    ).toBe(false);
  });

  it("blocks PrintScreen, Ctrl+P, Ctrl+S, and Ctrl+Shift+S for staff", () => {
    vi.useFakeTimers();
    authState.user = staffUser;
    render(<StaffScreenGuard />);

    const printScreen = new KeyboardEvent("keydown", {
      cancelable: true,
      key: "PrintScreen",
    });
    act(() => {
      window.dispatchEvent(printScreen);
    });
    expect(printScreen.defaultPrevented).toBe(true);
    expect(screen.getByTestId("staff-privacy-shield")).toBeVisible();
    expect(toastError).toHaveBeenCalledWith(
      "Screenshots are disabled for staff accounts.",
    );

    act(() => {
      vi.advanceTimersByTime(1_600);
    });
    expect(screen.queryByTestId("staff-privacy-shield")).toBeNull();

    for (const init of [
      { cancelable: true, ctrlKey: true, key: "p" },
      { cancelable: true, ctrlKey: true, key: "s" },
      { cancelable: true, ctrlKey: true, key: "S", shiftKey: true },
    ]) {
      const ev = new KeyboardEvent("keydown", init);
      act(() => {
        window.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(true);
    }
  });

  it("blocks contextmenu and copy outside inputs while allowing them inside inputs", () => {
    authState.user = staffUser;
    render(
      <div>
        <div data-testid="non-editable">Customer phone</div>
        <input aria-label="Plate number" defaultValue="KL01AB1234" />
        <StaffScreenGuard />
      </div>,
    );

    const nonEditable = screen.getByTestId("non-editable");
    const input = screen.getByLabelText("Plate number");

    const blockedCtx = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    nonEditable.dispatchEvent(blockedCtx);
    expect(blockedCtx.defaultPrevented).toBe(true);

    const allowedCtx = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(allowedCtx);
    expect(allowedCtx.defaultPrevented).toBe(false);

    const blockedCopy = new Event("copy", {
      bubbles: true,
      cancelable: true,
    });
    nonEditable.dispatchEvent(blockedCopy);
    expect(blockedCopy.defaultPrevented).toBe(true);

    const allowedCopy = new Event("copy", {
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(allowedCopy);
    expect(allowedCopy.defaultPrevented).toBe(false);
  });

  it("shows privacy shield when tab is hidden and hides it when visible again", () => {
    authState.user = staffUser;
    render(<StaffScreenGuard />);

    expect(screen.queryByTestId("staff-privacy-shield")).toBeNull();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.getByTestId("staff-privacy-shield")).toBeVisible();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.queryByTestId("staff-privacy-shield")).toBeNull();
  });
});
