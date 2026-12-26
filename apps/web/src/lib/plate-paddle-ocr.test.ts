import { describe, expect, it } from "vitest";

import { decodeCtcGreedy, PADDLE_EN_DICT } from "./plate-paddle-ocr";

describe("decodeCtcGreedy", () => {
  it("collapses repeated characters and ignores blanks", () => {
    const dict = ["K", "L", "0", "1"];
    const numClasses = 5; // 0 = blank, 1..4 = dict
    const seq = [0, 1, 1, 0, 2, 3, 0, 4, 4]; // K L 0 1
    const logits = new Float32Array(seq.length * numClasses);
    seq.forEach((cls, t) => {
      logits[t * numClasses + cls] = 0.9;
    });

    const decoded = decodeCtcGreedy(logits, seq.length, numClasses, dict);
    expect(decoded.text).toBe("KL01");
    expect(decoded.confidence).toBe(90);
  });

  it("handles raw logits via softmax", () => {
    const dict = ["A", "B"];
    const numClasses = 3;
    const logits = new Float32Array([
      -5, 10, -5, // A
      10, -5, -5, // blank
      -5, -5, 10, // B
    ]);
    const decoded = decodeCtcGreedy(logits, 3, numClasses, dict);
    expect(decoded.text).toBe("AB");
    expect(decoded.confidence).toBe(100);
  });

  it("ships the 95-character ASCII PaddleOCR English dictionary", () => {
    expect(PADDLE_EN_DICT).toHaveLength(95);
    expect(PADDLE_EN_DICT).toContain("A");
    expect(PADDLE_EN_DICT).toContain("0");
  });
});
