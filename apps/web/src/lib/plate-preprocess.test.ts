import { describe, expect, it } from "vitest";

import {
  buildPaddleRecTensor,
  computePaddleInputWidth,
  DEFAULT_BIKE_CROP,
  DEFAULT_CAR_CROP,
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

  it("builds normalized CHW Float32Array tensor for PaddleOCR", () => {
    expect(computePaddleInputWidth(400, 100, 48, 320)).toBe(192);
    expect(computePaddleInputWidth(1000, 50, 48, 320)).toBe(320);

    const pixels = new Uint8ClampedArray(4 * 2 * 4);
    // White pixel at (0,0) -> +1.0 across channels
    pixels[0] = 255;
    pixels[1] = 255;
    pixels[2] = 255;
    pixels[3] = 255;
    const imageData = { data: pixels, height: 2, width: 4 } as ImageData;
    const tensor = buildPaddleRecTensor(imageData, 48, 320);

    expect(tensor.dims).toEqual([1, 3, 48, 96]);
    expect(tensor.data.length).toBe(3 * 48 * 96);
    expect(tensor.data[0]).toBeCloseTo(1, 5);
    expect(tensor.data[tensor.dims[2] * tensor.dims[3]]).toBeCloseTo(1, 5);
  });

  it("encodes channels in BGR order for PaddleOCR", () => {
    const pixels = new Uint8ClampedArray(4 * 2 * 4);
    // Pure red pixel at (0,0) -> B=-1, G=-1, R=+1
    pixels[0] = 255;
    pixels[1] = 0;
    pixels[2] = 0;
    pixels[3] = 255;
    const imageData = { data: pixels, height: 2, width: 4 } as ImageData;
    const tensor = buildPaddleRecTensor(imageData, 48, 320);
    const planeSize = tensor.dims[2] * tensor.dims[3];

    expect(tensor.data[0]).toBeCloseTo(-1, 5);
    expect(tensor.data[planeSize]).toBeCloseTo(-1, 5);
    expect(tensor.data[2 * planeSize]).toBeCloseTo(1, 5);
  });
});
