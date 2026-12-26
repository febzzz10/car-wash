import { toCandidates, type PlateCandidate } from "./plate-normalise";
import {
  buildPaddleRecTensor,
  isLikelyTwoLinePlate,
  sliceHorizontalCanvas,
} from "./plate-preprocess";

// Standard PaddleOCR en_dict.txt (95 tokens) + trailing space token (use_space_char=True).
// Index 0 in CTC output is reserved for the blank token; dictionary chars map to 1..96.
export const PADDLE_EN_DICT: readonly string[] = [
  "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
  ":", ";", "<", "=", ">", "?", "@",
  "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M",
  "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z",
  "[", "\\", "]", "^", "_", "`",
  "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m",
  "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z",
  "{", "|", "}", "~", "!", "\"", "#", "$", "%", "&", "'", "(", ")",
  "*", "+", ",", "-", ".", "/", " ", " ",
];

export interface DecodedText {
  readonly confidence: number;
  readonly text: string;
}

export function decodeCtcGreedy(
  logits: Float32Array,
  timeSteps: number,
  numClasses: number,
  dictionary: readonly string[] = PADDLE_EN_DICT,
): DecodedText {
  if (timeSteps <= 0 || numClasses <= 1) {
    return { confidence: 0, text: "" };
  }

  let prevIdx = 0;
  let probSum = 0;
  let charCount = 0;
  const chars: string[] = [];

  for (let t = 0; t < timeSteps; t += 1) {
    const offset = t * numClasses;
    let bestIdx = 0;
    let bestVal = logits[offset] ?? -Infinity;
    let maxVal = bestVal;

    for (let c = 1; c < numClasses; c += 1) {
      const v = logits[offset + c] ?? -Infinity;
      if (v > bestVal) {
        bestVal = v;
        bestIdx = c;
      }
      if (v > maxVal) {
        maxVal = v;
      }
    }

    if (bestIdx !== 0 && bestIdx !== prevIdx) {
      const char = dictionary[bestIdx - 1];
      if (char !== undefined) {
        // Handle both softmax probabilities (0..1) and raw logits cleanly.
        let prob: number;
        if (bestVal >= 0 && bestVal <= 1 && maxVal <= 1) {
          prob = bestVal;
        } else {
          let expSum = 0;
          for (let c = 0; c < numClasses; c += 1) {
            expSum += Math.exp((logits[offset + c] ?? -Infinity) - maxVal);
          }
          prob = expSum > 0 ? Math.exp(bestVal - maxVal) / expSum : 0;
        }
        chars.push(char);
        probSum += prob;
        charCount += 1;
      }
    }
    prevIdx = bestIdx;
  }

  if (charCount === 0) {
    return { confidence: 0, text: "" };
  }
  return {
    confidence: Math.max(0, Math.min(100, Math.round((probSum / charCount) * 100))),
    text: chars.join(""),
  };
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

let cachedSessionPromise: Promise<OnnxSessionLike> | null = null;

async function getPaddleSession(): Promise<OnnxSessionLike> {
  if (cachedSessionPromise !== null) return cachedSessionPromise;
  cachedSessionPromise = (async () => {
    const ort = await import("onnxruntime-web/wasm");
    ort.env.wasm.wasmPaths = "/anpr/";
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    const session = await ort.InferenceSession.create(
      "/anpr/en_PP-OCRv4_rec_infer.onnx",
      { executionProviders: ["wasm"] },
    );
    return session as unknown as OnnxSessionLike;
  })().catch((error: unknown) => {
    cachedSessionPromise = null;
    throw error;
  });
  return cachedSessionPromise;
}

async function recognizeSingleLine(
  session: OnnxSessionLike,
  canvas: HTMLCanvasElement,
): Promise<DecodedText> {
  const ctx = canvas.getContext("2d");
  if (ctx === null) return { confidence: 0, text: "" };
  const imageData = ctx.getImageData(
    0,
    0,
    Math.max(1, canvas.width),
    Math.max(1, canvas.height),
  );
  const { data, dims } = buildPaddleRecTensor(imageData, 48, 320);
  const ort = await import("onnxruntime-web/wasm");
  const tensor = new ort.Tensor("float32", data, [...dims]);
  const inputName = session.inputNames[0] ?? "x";
  const outputName = session.outputNames[0] ?? "";
  const outputs = await session.run({ [inputName]: tensor });
  const output = outputs[outputName] ?? Object.values(outputs)[0];
  if (output === undefined) return { confidence: 0, text: "" };

  const outDims = output.dims;
  const timeSteps = outDims[1] ?? 0;
  const numClasses = outDims[2] ?? 0;
  const logits =
    output.data instanceof Float32Array
      ? output.data
      : Float32Array.from(output.data);
  return decodeCtcGreedy(logits, timeSteps, numClasses, PADDLE_EN_DICT);
}

export async function readPlateWithPaddleOnnx(
  cropCanvas: HTMLCanvasElement,
  timeoutMs = 12_000,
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
      const session = await getPaddleSession();
      const rawItems: { confidence: number; text: string }[] = [];

      if (isLikelyTwoLinePlate(cropCanvas.width, cropCanvas.height)) {
        const top = await recognizeSingleLine(
          session,
          sliceHorizontalCanvas(cropCanvas, 0, 0.54),
        );
        const bottom = await recognizeSingleLine(
          session,
          sliceHorizontalCanvas(cropCanvas, 0.46, 1),
        );
        if (top.text.trim() && bottom.text.trim()) {
          rawItems.push({
            confidence: Math.round((top.confidence + bottom.confidence) / 2),
            text: `${top.text} ${bottom.text}`,
          });
        }
      }

      const full = await recognizeSingleLine(session, cropCanvas);
      if (full.text.trim()) {
        rawItems.push(full);
      }

      return toCandidates(rawItems);
    };

    return await Promise.race([run(), timeoutPromise]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}
