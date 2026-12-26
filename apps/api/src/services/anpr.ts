import { normalizeRegistration } from "@washpro/domain";

import { ApiError } from "../http/errors";

export const ANPR_PRIMARY_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
export const ANPR_FALLBACK_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";

export interface PlateCandidate {
  readonly confidence: number;
  readonly display: string;
  readonly search: string;
}

export interface AnprReadResult {
  readonly candidates: readonly PlateCandidate[];
  readonly model: string;
  readonly source: "workers_ai";
}

export type WorkersAiRunner = (
  model: string,
  input: Record<string, unknown>,
) => Promise<unknown>;

const PLATE_PROMPT = [
  "You are reading a cropped photograph of a vehicle license plate (often Indian single-line car plates or two-line two-wheeler plates, including BH series).",
  "Ignore blue IND badges, state emblems, bolts, frames, and stickers.",
  "Combine two-line plates into a single registration string in reading order (top line then bottom line).",
  'Respond ONLY with strict JSON in this exact format: {"plate":"KL01AB1234","confidence":92}',
  'If no license plate characters are readable, respond ONLY with: {"plate":null,"confidence":0}',
].join(" ");

function clampConfidence(value: unknown, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  const normalized = num > 0 && num <= 1 ? num * 100 : num;
  return Math.max(0, Math.min(100, Math.round(normalized)));
}

function stripPlateNoise(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/gu, " ")
    .replace(/^\s*IND\b[\s:-]*/iu, "")
    .replace(/[^A-Za-z0-9\s-]/gu, "")
    .trim();
}

function toCandidate(
  rawText: string,
  confidence: number,
): PlateCandidate | null {
  const cleaned = stripPlateNoise(rawText);
  if (cleaned.length === 0) return null;
  let normalized: { readonly display: string; readonly search: string };
  try {
    normalized = normalizeRegistration(cleaned);
  } catch {
    return null;
  }
  const search = normalized.search;
  if (search.length < 4 || search.length > 16) return null;
  if (!/[A-Z]/u.test(search) || !/\d/u.test(search)) return null;
  return {
    confidence: clampConfidence(confidence, 75),
    display: normalized.display,
    search,
  };
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const unfenced = text
    .replace(/```(?:json)?/giu, "")
    .replace(/```/gu, "")
    .trim();
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(unfenced.slice(start, end + 1));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractCandidatesFromJsonObject(
  json: Record<string, unknown>,
  defaultConfidence = 75,
): readonly PlateCandidate[] {
  const bySearch = new Map<string, PlateCandidate>();
  const push = (value: string, confidence: number) => {
    const candidate = toCandidate(value, confidence);
    if (candidate === null) return;
    const existing = bySearch.get(candidate.search);
    if (existing === undefined || candidate.confidence > existing.confidence) {
      bySearch.set(candidate.search, candidate);
    }
  };

  const baseConf = clampConfidence(json.confidence, defaultConfidence);
  if (typeof json.plate === "string" && json.plate.trim().length > 0) {
    push(json.plate, baseConf);
  }
  if (Array.isArray(json.candidates)) {
    for (const item of json.candidates) {
      if (typeof item === "string") {
        push(item, baseConf);
      } else if (item !== null && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        const text =
          typeof obj.plate === "string"
            ? obj.plate
            : typeof obj.text === "string"
              ? obj.text
              : null;
        if (text !== null) {
          push(text, clampConfidence(obj.confidence, baseConf));
        }
      }
    }
  }

  return [...bySearch.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);
}

export function extractPlateCandidatesFromText(
  rawText: string,
  defaultConfidence = 75,
): readonly PlateCandidate[] {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) return [];

  const json = extractJsonObject(trimmed);
  if (json !== null) {
    return extractCandidatesFromJsonObject(json, defaultConfidence);
  }

  const bySearch = new Map<string, PlateCandidate>();
  const push = (value: string, confidence: number) => {
    const candidate = toCandidate(value, confidence);
    if (candidate === null) return;
    const existing = bySearch.get(candidate.search);
    if (existing === undefined || candidate.confidence > existing.confidence) {
      bySearch.set(candidate.search, candidate);
    }
  };

  // Fallback: merge multi-line plate text (e.g. "KL 01\nAB 1234").
  if (trimmed.includes("\n")) {
    push(trimmed.replace(/\s*\n\s*/gu, " "), Math.min(defaultConfidence, 70));
  }
  const tokens = trimmed.match(/[A-Z0-9][A-Z0-9\s-]{2,15}[A-Z0-9]/giu) ?? [];
  for (const token of tokens) {
    push(token, Math.min(defaultConfidence, 65));
  }

  return [...bySearch.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);
}

export function extractCandidatesFromAiOutput(
  output: unknown,
  defaultConfidence = 75,
): readonly PlateCandidate[] {
  if (typeof output === "string") {
    return extractPlateCandidatesFromText(output, defaultConfidence);
  }
  if (output === null || typeof output !== "object" || Array.isArray(output)) {
    return [];
  }

  const record = output as Record<string, unknown>;

  if (
    record.response !== null &&
    typeof record.response === "object" &&
    !Array.isArray(record.response)
  ) {
    const fromResponseObj = extractCandidatesFromJsonObject(
      record.response as Record<string, unknown>,
      defaultConfidence,
    );
    if (fromResponseObj.length > 0) return fromResponseObj;
  } else if (typeof record.response === "string") {
    const fromResponseText = extractPlateCandidatesFromText(
      record.response,
      defaultConfidence,
    );
    if (fromResponseText.length > 0) return fromResponseText;
  }

  if (Array.isArray(record.choices) && record.choices.length > 0) {
    const firstChoice = record.choices[0];
    if (firstChoice !== null && typeof firstChoice === "object") {
      const message = (firstChoice as Record<string, unknown>).message;
      if (message !== null && typeof message === "object") {
        const content = (message as Record<string, unknown>).content;
        if (typeof content === "string") {
          const fromChoice = extractPlateCandidatesFromText(
            content,
            defaultConfidence,
          );
          if (fromChoice.length > 0) return fromChoice;
        } else if (Array.isArray(content)) {
          const joined = content
            .map((part) => {
              if (part !== null && typeof part === "object") {
                const text = (part as Record<string, unknown>).text;
                return typeof text === "string" ? text : "";
              }
              return "";
            })
            .join("\n");
          const fromChoiceParts = extractPlateCandidatesFromText(
            joined,
            defaultConfidence,
          );
          if (fromChoiceParts.length > 0) return fromChoiceParts;
        }
      }
    }
  }

  if (typeof record.text === "string") {
    return extractPlateCandidatesFromText(record.text, defaultConfidence);
  }

  return [];
}

export async function readPlateWithWorkersAi(
  runner: WorkersAiRunner,
  imageDataUrl: string,
): Promise<AnprReadResult> {
  const input: Record<string, unknown> = {
    max_tokens: 120,
    messages: [
      {
        content: [
          { text: PLATE_PROMPT, type: "text" },
          { image_url: { url: imageDataUrl }, type: "image_url" },
        ],
        role: "user",
      },
    ],
    temperature: 0,
  };

  let lastError: unknown = null;
  let lastSucceededModel: string | null = null;

  for (const model of [ANPR_PRIMARY_MODEL, ANPR_FALLBACK_MODEL]) {
    try {
      const output = await runner(model, input);
      lastSucceededModel = model;
      const candidates = extractCandidatesFromAiOutput(output);
      if (candidates.length > 0) {
        return {
          candidates,
          model,
          source: "workers_ai",
        };
      }
    } catch (error) {
      lastError = error;
    }
  }

  if (lastSucceededModel === null && lastError !== null) {
    throw new ApiError(
      502,
      "ANPR_UNAVAILABLE",
      "Unable to read the number plate right now.",
    );
  }

  return {
    candidates: [],
    model: lastSucceededModel ?? ANPR_PRIMARY_MODEL,
    source: "workers_ai",
  };
}
