import { describe, expect, it } from "vitest";

import {
  confidenceBand,
  sanitisePlateText,
  toCandidates,
} from "./plate-normalise";

describe("plate-normalise", () => {
  it("strips IND badge and punctuation", () => {
    expect(sanitisePlateText("IND KL-01 AB 1234!")).toBe("KL-01 AB 1234");
  });

  it("classifies confidence bands", () => {
    expect(confidenceBand(85)).toBe("high");
    expect(confidenceBand(60)).toBe("medium");
    expect(confidenceBand(20)).toBe("low");
  });

  it("deduplicates, normalizes, and ranks candidates", () => {
    const result = toCandidates([
      { confidence: 70, text: "kl-01 ab 1234" },
      { confidence: 92, text: "IND KL01AB1234" },
      { confidence: 80, text: "MH 12 DE 1433" },
      { confidence: 99, text: "AB" }, // too short
      { confidence: 99, text: "ABCDEF" }, // no digits
    ]);
    expect(result.map((c) => c.search)).toEqual(["KL01AB1234", "MH12DE1433"]);
    expect(result[0]?.confidence).toBe(92);
  });
});
