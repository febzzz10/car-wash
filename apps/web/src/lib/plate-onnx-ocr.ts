import { toCandidates, type PlateCandidate } from "./plate-normalise";
import {
  buildFastPlateTensor,
  FAST_PLATE_HEIGHT,
  FAST_PLATE_PAD_VALUE,
  FAST_PLATE_WIDTH,
} from "./plate-preprocess";

export const INDIAN_PLATE_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_";
export const INDIAN_PLATE_SLOTS = 12;
export const INDIAN_PLATE_PAD_CHAR = "_";

const TO_LETTER: Readonly<Record<string, string>> = {
  "0": "O",
  "1": "I",
  "2": "Z",
  "5": "S",
  "6": "G",
  "8": "B",
};

const TO_DIGIT: Readonly<Record<string, string>> = {
  B: "8",
  D: "0",
  G: "6",
  I: "1",
  L: "1",
  O: "0",
  Q: "0",
  S: "5",
  Z: "2",
};

const STANDARD_RTO_PATTERN = /^[A-Z]{2}\d{2}[A-Z]{1,3}\d{4}$/u;
const BHARAT_RTO_PATTERN = /^\d{2}BH\d{4}[A-Z]{2}$/u;

export interface DecodedText {
  readonly confidence: number;
  readonly text: string;
}

export function decodeFastPlateSlots(
  logits: Float32Array,
  slots = INDIAN_PLATE_SLOTS,
  numClasses = INDIAN_PLATE_ALPHABET.length,
  alphabet = INDIAN_PLATE_ALPHABET,
): DecodedText {
  if (slots <= 0 || numClasses <= 0) {
    return { confidence: 0, text: "" };
  }

  const chars: string[] = [];
  let probSum = 0;
  let charCount = 0;

  for (let slot = 0; slot < slots; slot += 1) {
    const offset = slot * numClasses;
    let bestIdx = 0;
    let bestVal = logits[offset] ?? -Infinity;
    let maxVal = bestVal;
    let rowSum = 0;
    let allNonNegative = true;

    for (let c = 0; c < numClasses; c += 1) {
      const v = logits[offset + c] ?? -Infinity;
      if (v > bestVal) {
        bestVal = v;
        bestIdx = c;
      }
      if (v > maxVal) {
        maxVal = v;
      }
      if (v < 0) {
        allNonNegative = false;
      }
      rowSum += v;
    }

    const ch = alphabet[bestIdx];
    if (ch !== undefined && ch !== INDIAN_PLATE_PAD_CHAR) {
      // Handle both softmax probabilities (output sums ~1.0) and raw logits.
      let prob: number;
      if (allNonNegative && maxVal <= 1.01 && rowSum >= 0.98 && rowSum <= 1.02) {
        prob = bestVal;
      } else {
        let expSum = 0;
        for (let c = 0; c < numClasses; c += 1) {
          expSum += Math.exp((logits[offset + c] ?? -Infinity) - maxVal);
        }
        prob = expSum > 0 ? Math.exp(bestVal - maxVal) / expSum : 0;
      }
      chars.push(ch);
      probSum += prob;
      charCount += 1;
    }
  }

  if (charCount === 0) {
    return { confidence: 0, text: "" };
  }

  return {
    confidence: Math.max(
      0,
      Math.min(100, Math.round((probSum / charCount) * 100)),
    ),
    text: chars.join(""),
  };
}

function coerceAt(text: string, index: number, target: "letter" | "digit"): string {
  const ch = text[index] ?? "";
  if (target === "letter") {
    return /^[A-Z]$/u.test(ch) ? ch : (TO_LETTER[ch] ?? ch);
  }
  return /^\d$/u.test(ch) ? ch : (TO_DIGIT[ch] ?? ch);
}

function countDifferences(a: string, b: string): number {
  let diffs = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) diffs += 1;
  }
  return diffs;
}

/**
 * Corrects common OCR confusions (O<->0, I<->1, B<->8, S<->5, Z<->2, G<->6)
 * using Indian standard (SS DD L{1..3} NNNN) and Bharat (YY BH NNNN LL) layouts.
 * Returns null if the plate is already valid, has no letters, doesn't match either
 * format, or would require more than 2 character substitutions.
 */
export function applyIndianRtoCorrection(raw: string): string | null {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/gu, "");
  if (clean.length < 9 || clean.length > 11) return null;
  if (!/[A-Z]/u.test(clean) || !/\d/u.test(clean)) return null;

  if (STANDARD_RTO_PATTERN.test(clean) || BHARAT_RTO_PATTERN.test(clean)) {
    return null;
  }

  // Try Bharat series (10 chars: YY BH NNNN LL) when middle looks like BH.
  if (clean.length === 10) {
    const bhCandidate = [
      coerceAt(clean, 0, "digit"),
      coerceAt(clean, 1, "digit"),
      coerceAt(clean, 2, "letter"),
      coerceAt(clean, 3, "letter"),
      coerceAt(clean, 4, "digit"),
      coerceAt(clean, 5, "digit"),
      coerceAt(clean, 6, "digit"),
      coerceAt(clean, 7, "digit"),
      coerceAt(clean, 8, "letter"),
      coerceAt(clean, 9, "letter"),
    ].join("");
    if (
      BHARAT_RTO_PATTERN.test(bhCandidate) &&
      bhCandidate !== clean &&
      countDifferences(clean, bhCandidate) <= 2
    ) {
      return bhCandidate;
    }
  }

  // Try standard Indian series: 2 letters, 2 digits, 1..3 letters, 4 digits.
  const seriesLen = clean.length - 8;
  if (seriesLen >= 1 && seriesLen <= 3) {
    const chars: string[] = [];
    for (let i = 0; i < clean.length; i += 1) {
      const isLetter = i < 2 || (i >= 4 && i < 4 + seriesLen);
      chars.push(coerceAt(clean, i, isLetter ? "letter" : "digit"));
    }
    const candidate = chars.join("");
    if (
      STANDARD_RTO_PATTERN.test(candidate) &&
      candidate !== clean &&
      countDifferences(clean, candidate) <= 2
    ) {
      return candidate;
    }
  }

  return null;
}

interface OnnxSessionLike {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(
    feeds: Record<string, unknown>,
  ): Promise<
    Record<
      string,
      { readonly data: ArrayLike<number>; readonly dims: readonly number[] }
    >
  >;
}

const MODEL_URL = "/anpr/indian_plate_cct_s.onnx";
const MODEL_CACHE_NAME = "washpro-anpr-v1";

let cachedSessionPromise: Promise<OnnxSessionLike> | null = null;
let sessionReady = false;
let lastOnnxError: string | null = null;

function formatSafeError(error: unknown): string {
  if (error instanceof Error) {
    const cleanMsg = error.message
      .replace(/https?:\/\/\S+/gu, "[url]")
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, 100);
    return cleanMsg ? `${error.name}: ${cleanMsg}` : error.name;
  }
  return "Unable to initialize offline OCR.";
}

export function isOnnxOcrReady(): boolean {
  return sessionReady;
}

export function getLastOnnxError(): string | null {
  return lastOnnxError;
}

async function loadModelSource(): Promise<Uint8Array | string> {
  if (typeof caches === "undefined") {
    return MODEL_URL;
  }
  try {
    const cache = await caches.open(MODEL_CACHE_NAME);
    const cached = await cache.match(MODEL_URL);
    if (cached !== undefined) {
      return new Uint8Array(await cached.arrayBuffer());
    }
    const response = await fetch(MODEL_URL);
    if (!response.ok) {
      throw new Error(`Failed to fetch offline plate model (${response.status}).`);
    }
    void cache.put(MODEL_URL, response.clone()).catch(() => undefined);
    // Clean up any older washpro-anpr-* caches in the background.
    void caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith("washpro-anpr-") && key !== MODEL_CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .catch(() => undefined);
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return MODEL_URL;
  }
}

async function getOnnxSession(): Promise<OnnxSessionLike> {
  if (cachedSessionPromise !== null) return cachedSessionPromise;
  cachedSessionPromise = (async () => {
    const ort = await import("onnxruntime-web/wasm");
    ort.env.wasm.wasmPaths = "/anpr/";
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    const modelSource = await loadModelSource();
    const session =
      typeof modelSource === "string"
        ? await ort.InferenceSession.create(modelSource, {
            executionProviders: ["wasm"],
          })
        : await ort.InferenceSession.create(modelSource, {
            executionProviders: ["wasm"],
          });
    sessionReady = true;
    lastOnnxError = null;
    return session as unknown as OnnxSessionLike;
  })().catch((error: unknown) => {
    cachedSessionPromise = null;
    sessionReady = false;
    lastOnnxError = formatSafeError(error);
    throw error;
  });
  return cachedSessionPromise;
}

export async function prewarmOnnxOcr(): Promise<boolean> {
  try {
    await getOnnxSession();
    return true;
  } catch {
    return false;
  }
}

export async function readPlateWithOnnx(
  cropCanvas: HTMLCanvasElement,
  timeoutMs = 30_000,
): Promise<readonly PlateCandidate[]> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(
      () => reject(new Error("On-device OCR timed out.")),
      timeoutMs,
    );
  });

  try {
    const run = async (): Promise<readonly PlateCandidate[]> => {
      const ctx = cropCanvas.getContext("2d");
      if (ctx === null) return [];
      const imageData = ctx.getImageData(
        0,
        0,
        Math.max(1, cropCanvas.width),
        Math.max(1, cropCanvas.height),
      );
      const { data, dims } = buildFastPlateTensor(
        imageData,
        FAST_PLATE_HEIGHT,
        FAST_PLATE_WIDTH,
        FAST_PLATE_PAD_VALUE,
      );
      const session = await getOnnxSession();
      const ort = await import("onnxruntime-web/wasm");
      const tensor = new ort.Tensor("uint8", data, [...dims]);
      const inputName = session.inputNames[0] ?? "input";
      const outputName = session.outputNames[0] ?? "plate";
      const outputs = await session.run({ [inputName]: tensor });
      const output = outputs[outputName] ?? Object.values(outputs)[0];
      if (output === undefined) return [];

      const slots = output.dims[1] ?? INDIAN_PLATE_SLOTS;
      const numClasses = output.dims[2] ?? INDIAN_PLATE_ALPHABET.length;
      const logits =
        output.data instanceof Float32Array
          ? output.data
          : Float32Array.from(output.data);
      const decoded = decodeFastPlateSlots(
        logits,
        slots,
        numClasses,
        INDIAN_PLATE_ALPHABET,
      );
      if (!decoded.text.trim()) return [];

      const rawItems: { confidence: number; text: string }[] = [decoded];
      const corrected = applyIndianRtoCorrection(decoded.text);
      if (corrected !== null) {
        rawItems.unshift({
          confidence: Math.min(99, decoded.confidence + 1),
          text: corrected,
        });
      }

      return toCandidates(rawItems);
    };

    return await Promise.race([run(), timeoutPromise]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}
