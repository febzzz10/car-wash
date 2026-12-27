import { describe, expect, it } from "vitest";

import {
  buildFastPlateTensor,
  DEFAULT_BIKE_CROP,
  DEFAULT_CAR_CROP,
  FAST_PLATE_HEIGHT,
  FAST_PLATE_PAD_VALUE,
  FAST_PLATE_WIDTH,
  isLikelyTwoLinePlate,
  resolveCropRect,
} from "./plate-preprocess";

describe("plate-preprocess", () => {
  it("pads and clamps crop rect inside frame bounds", () => {
    const rect = resolveCropRect(
      1000,
      500,
      { height: 0.3, width: 0.8, x: 0.1, y: 0.35 },
      0.08,
    );
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(1000);
    expect(rect.y + rect.height).toBeLessThanOrEqual(500);
  });

  it("distinguishes single-line car and two-line bike aspect ratios", () => {
    expect(isLikelyTwoLinePlate(300, 80)).toBe(false);
    expect(isLikelyTwoLinePlate(200, 140)).toBe(true);
    expect(DEFAULT_CAR_CROP.height).toBeLessThan(DEFAULT_BIKE_CROP.height);
  });

  it("builds letterboxed grayscale Uint8Array tensor for fast-plate-ocr", () => {
    const srcW = 160;
    const srcH = 32;
    const pixels = new Uint8ClampedArray(srcW * srcH * 4);
    // Pure white image -> 255 inside centered band, 114 padding top/bottom
    for (let i = 0; i < srcW * srcH; i += 1) {
      pixels[i * 4] = 255;
      pixels[i * 4 + 1] = 255;
      pixels[i * 4 + 2] = 255;
      pixels[i * 4 + 3] = 255;
    }
    const imageData = { data: pixels, height: srcH, width: srcW } as ImageData;
    const tensor = buildFastPlateTensor(imageData);

    expect(tensor.dims).toEqual([1, FAST_PLATE_HEIGHT, FAST_PLATE_WIDTH, 1]);
    expect(tensor.data).toBeInstanceOf(Uint8Array);
    expect(tensor.data.length).toBe(FAST_PLATE_HEIGHT * FAST_PLATE_WIDTH);
    // Top row is letterbox padding (114)
    expect(tensor.data[0]).toBe(FAST_PLATE_PAD_VALUE);
    // Center row is white image (255)
    expect(tensor.data[32 * FAST_PLATE_WIDTH + 80]).toBe(255);
    // Bottom row is letterbox padding (114)
    expect(tensor.data[63 * FAST_PLATE_WIDTH + 80]).toBe(FAST_PLATE_PAD_VALUE);
  });

  it("uses OpenCV grayscale weighting (0.299R + 0.587G + 0.114B)", () => {
    const srcW = 160;
    const srcH = 64;
    const pixels = new Uint8ClampedArray(srcW * srcH * 4);
    // Pure red -> round(0.299 * 255) = 76
    for (let i = 0; i < srcW * srcH; i += 1) {
      pixels[i * 4] = 255;
      pixels[i * 4 + 1] = 0;
      pixels[i * 4 + 2] = 0;
      pixels[i * 4 + 3] = 255;
    }
    const imageData = { data: pixels, height: srcH, width: srcW } as ImageData;
    const tensor = buildFastPlateTensor(imageData);

    expect(tensor.data[0]).toBe(76);
    expect(tensor.data[32 * FAST_PLATE_WIDTH + 80]).toBe(76);
  });
});
