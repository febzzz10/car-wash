import { normalizeRegistration } from "@washpro/domain";

export interface PlateCandidate {
  readonly confidence: number;
  readonly display: string;
  readonly search: string;
}

export type ConfidenceBand = "high" | "medium" | "low";

export function confidenceBand(confidence: number): ConfidenceBand {
  if (confidence >= 75) return "high";
  if (confidence >= 45) return "medium";
  return "low";
}

export function sanitisePlateText(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/gu, " ")
    .replace(/^\s*IND\b[\s:-]*/iu, "")
    .replace(/[^A-Za-z0-9\s-]/gu, "")
    .trim();
}

export function toCandidates(
  rawItems: readonly { readonly confidence: number; readonly text: string }[],
): readonly PlateCandidate[] {
  const bySearch = new Map<string, PlateCandidate>();

  for (const item of rawItems) {
    const cleaned = sanitisePlateText(item.text);
    if (cleaned.length === 0) continue;
    let normalized: { readonly display: string; readonly search: string };
    try {
      normalized = normalizeRegistration(cleaned);
    } catch {
      continue;
    }
    if (normalized.search.length < 4 || normalized.search.length > 16) continue;
    if (!/[A-Z]/u.test(normalized.search) || !/\d/u.test(normalized.search)) {
      continue;
    }
    const confidence = Number.isFinite(item.confidence)
      ? Math.max(0, Math.min(100, Math.round(item.confidence)))
      : 0;
    const existing = bySearch.get(normalized.search);
    if (existing === undefined || confidence > existing.confidence) {
      bySearch.set(normalized.search, {
        confidence,
        display: normalized.display,
        search: normalized.search,
      });
    }
  }

  return [...bySearch.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);
}
