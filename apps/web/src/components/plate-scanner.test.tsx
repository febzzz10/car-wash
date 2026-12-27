import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlateScannerDialog } from "./plate-scanner";

vi.mock("./toast", () => ({
  useToast: () => ({ error: vi.fn(), success: vi.fn() }),
}));

vi.mock("../lib/plate-onnx-ocr", () => ({
  isOnnxOcrReady: () => false,
  prewarmOnnxOcr: () => Promise.resolve(false),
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

  it("explains when the offline OCR model is not cached yet", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: undefined,
    });
    const originalCreateBitmap = globalThis.createImageBitmap;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;

    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      value: vi.fn().mockResolvedValue({
        close: vi.fn(),
        height: 300,
        width: 400,
      }),
    });
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
      drawImage: vi.fn(),
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi
      .fn()
      .mockReturnValue("data:image/jpeg;base64,fake");

    try {
      const user = userEvent.setup();
      render(
        <PlateScannerDialog
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          open
          reader={async () => ({
            candidates: [],
            fallbackError: "offline_model_not_ready",
            fallbackUsed: true,
            source: "on_device",
          })}
        />,
      );

      const input = document.querySelector(
        'input[type="file"]',
      ) as HTMLInputElement;
      const file = new File(["fake"], "plate.jpg", { type: "image/jpeg" });
      await user.upload(input, file);
      await user.click(await screen.findByRole("button", { name: /read plate/i }));

      expect(
        await screen.findByText(/Offline model not loaded yet/i),
      ).toBeInTheDocument();
    } finally {
      Object.defineProperty(globalThis, "createImageBitmap", {
        configurable: true,
        value: originalCreateBitmap,
      });
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
    }
  });
});
