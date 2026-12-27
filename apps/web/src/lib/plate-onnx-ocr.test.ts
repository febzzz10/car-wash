import { describe, expect, it } from "vitest";

import {
  applyIndianRtoCorrection,
  decodeFastPlateSlots,
  INDIAN_PLATE_ALPHABET,
  INDIAN_PLATE_SLOTS,
  isOnnxOcrReady,
} from "./plate-onnx-ocr";

function makeSoftmaxSlots(text: string, confidence = 0.95): Float32Array {
  const numClasses = INDIAN_PLATE_ALPHABET.length;
  const data = new Float32Array(INDIAN_PLATE_SLOTS * numClasses);
  const padded = text.padEnd(INDIAN_PLATE_SLOTS, "_");
  const remainder = (1 - confidence) / (numClasses - 1);

  for (let slot = 0; slot < INDIAN_PLATE_SLOTS; slot += 1) {
    const ch = padded[slot] ?? "_";
    const targetIdx = INDIAN_PLATE_ALPHABET.indexOf(ch);
    for (let c = 0; c < numClasses; c += 1) {
      data[slot * numClasses + c] = c === targetIdx ? confidence : remainder;
    }
  }
  return data;
}

describe("decodeFastPlateSlots", () => {
  it("decodes 12-slot Indian plate softmax output and strips pad chars", () => {
    const decoded = decodeFastPlateSlots(makeSoftmaxSlots("KL01AB1234", 0.96));
    expect(decoded.text).toBe("KL01AB1234");
    expect(decoded.confidence).toBe(96);
  });

  it("handles raw logits via softmax", () => {
    const numClasses = INDIAN_PLATE_ALPHABET.length;
    const data = new Float32Array(INDIAN_PLATE_SLOTS * numClasses);
    data.fill(-5);
    const chars = "KL07".padEnd(INDIAN_PLATE_SLOTS, "_");
    for (let slot = 0; slot < INDIAN_PLATE_SLOTS; slot += 1) {
      const idx = INDIAN_PLATE_ALPHABET.indexOf(chars[slot] ?? "_");
      data[slot * numClasses + idx] = 10;
    }
    const decoded = decodeFastPlateSlots(data);
    expect(decoded.text).toBe("KL07");
    expect(decoded.confidence).toBe(100);
  });

  it("returns empty string and 0 confidence when all slots are padding", () => {
    const decoded = decodeFastPlateSlots(makeSoftmaxSlots("", 0.99));
    expect(decoded.text).toBe("");
    expect(decoded.confidence).toBe(0);
  });

  it("uses the 37-character fast-plate-ocr alphabet", () => {
    expect(INDIAN_PLATE_ALPHABET).toBe("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_");
    expect(INDIAN_PLATE_ALPHABET).toHaveLength(37);
  });
});

describe("applyIndianRtoCorrection", () => {
  it("fixes common letter/digit confusions in standard Indian plates", () => {
    expect(applyIndianRtoCorrection("KL01A81234")).toBe("KL01AB1234");
    expect(applyIndianRtoCorrection("KLO1AB1Z34")).toBe("KL01AB1234");
    expect(applyIndianRtoCorrection("5L01AB1234")).toBe("SL01AB1234");
    expect(applyIndianRtoCorrection("DL01CA81234")).toBe("DL01CAB1234");
  });

  it("fixes Bharat series plates", () => {
    expect(applyIndianRtoCorrection("228H1234AA")).toBe("22BH1234AA");
    expect(applyIndianRtoCorrection("ZZBH1234AA")).toBe("22BH1234AA");
  });

  it("returns null for already-valid or non-matching plates", () => {
    expect(applyIndianRtoCorrection("KL01AB1234")).toBeNull();
    expect(applyIndianRtoCorrection("22BH1234AA")).toBeNull();
    expect(applyIndianRtoCorrection("KL41M93")).toBeNull();
    expect(applyIndianRtoCorrection("123456789")).toBeNull();
  });

  it("reports on-device ONNX session as not ready before loading", () => {
    expect(isOnnxOcrReady()).toBe(false);
  });
});
