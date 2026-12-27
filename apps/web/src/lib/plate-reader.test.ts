import { describe, expect, it, vi } from "vitest";

import { readNumberPlate } from "./plate-reader";

function fakeCanvas(): HTMLCanvasElement {
  return {
    height: 100,
    toDataURL: () => "data:image/jpeg;base64,fake",
    width: 300,
  } as unknown as HTMLCanvasElement;
}

describe("readNumberPlate (hybrid)", () => {
  it("returns Workers AI result without invoking on-device fallback", async () => {
    const cloudReader = vi.fn().mockResolvedValue([
      { confidence: 92, display: "KL01AB1234", search: "KL01AB1234" },
    ]);
    const onDeviceReader = vi.fn();

    const outcome = await readNumberPlate(fakeCanvas(), {
      cloudReader,
      onDeviceReader,
    });

    expect(outcome.source).toBe("workers_ai");
    expect(outcome.fallbackUsed).toBe(false);
    expect(outcome.candidates[0]?.search).toBe("KL01AB1234");
    expect(onDeviceReader).not.toHaveBeenCalled();
  });

  it("falls back to on-device PaddleOCR when cloud reader throws", async () => {
    const cloudReader = vi.fn().mockRejectedValue(new Error("offline"));
    const onDeviceReader = vi.fn().mockResolvedValue([
      { confidence: 78, display: "MH12DE1433", search: "MH12DE1433" },
    ]);

    const outcome = await readNumberPlate(fakeCanvas(), {
      cloudReader,
      onDeviceReader,
    });

    expect(outcome.source).toBe("on_device");
    expect(outcome.fallbackUsed).toBe(true);
    expect(outcome.candidates[0]?.search).toBe("MH12DE1433");
  });

  it("falls back to on-device PaddleOCR when cloud returns empty candidates", async () => {
    const cloudReader = vi.fn().mockResolvedValue([]);
    const onDeviceReader = vi.fn().mockResolvedValue([
      { confidence: 64, display: "TN09AB1234", search: "TN09AB1234" },
    ]);

    const outcome = await readNumberPlate(fakeCanvas(), {
      cloudReader,
      onDeviceReader,
    });

    expect(outcome.source).toBe("on_device");
    expect(outcome.fallbackUsed).toBe(true);
    expect(outcome.candidates[0]?.search).toBe("TN09AB1234");
  });

  it("returns empty safely if both cloud and on-device readers fail", async () => {
    const cloudReader = vi.fn().mockRejectedValue(new Error("down"));
    const onDeviceReader = vi.fn().mockRejectedValue(new Error("wasm error"));

    const outcome = await readNumberPlate(fakeCanvas(), {
      cloudReader,
      onDeviceReader,
    });

    expect(outcome.candidates).toEqual([]);
    expect(outcome.fallbackUsed).toBe(true);
    expect(outcome.source).toBe("on_device");
    expect(outcome.fallbackError).toBe("ocr_failed");
  });

  it("reports offline_model_not_ready when on-device OCR fails offline", async () => {
    const originalOnLine = navigator.onLine;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });
    try {
      const outcome = await readNumberPlate(fakeCanvas(), {
        cloudReader: vi.fn().mockRejectedValue(new Error("offline")),
        onDeviceReader: vi.fn().mockRejectedValue(new Error("fetch failed")),
      });
      expect(outcome.candidates).toEqual([]);
      expect(outcome.fallbackUsed).toBe(true);
      expect(outcome.source).toBe("on_device");
      expect(outcome.fallbackError).toBe("offline_model_not_ready");
    } finally {
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        value: originalOnLine,
      });
    }
  });
});
