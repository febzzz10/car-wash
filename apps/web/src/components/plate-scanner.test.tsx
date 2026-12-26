import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlateScannerDialog } from "./plate-scanner";

vi.mock("./toast", () => ({
  useToast: () => ({ error: vi.fn(), success: vi.fn() }),
}));

afterEach(() => {
  cleanup();
});

describe("PlateScannerDialog", () => {
  it("falls back to manual entry when camera is unavailable and normalizes confirmed plate", async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: undefined,
    });

    const user = userEvent.setup();
    render(
      <PlateScannerDialog
        onClose={onClose}
        onConfirm={onConfirm}
        open
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /camera is not available/i,
    );

    await user.click(screen.getByRole("button", { name: "Type manually" }));
    const input = screen.getByLabelText("Registration number");
    await user.type(input, "kl-01 ab 1234");
    await user.click(screen.getByRole("button", { name: "Use plate" }));

    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ search: "KL01AB1234" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stops media tracks when closed", async () => {
    const stop = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop }],
        }),
      },
    });

    const { rerender } = render(
      <PlateScannerDialog onClose={vi.fn()} onConfirm={vi.fn()} open />,
    );

    await waitFor(() =>
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled(),
    );

    rerender(
      <PlateScannerDialog onClose={vi.fn()} onConfirm={vi.fn()} open={false} />,
    );
    await waitFor(() => expect(stop).toHaveBeenCalled());
  });
});
