import { api, jsonBody } from "./api";
import { toCandidates, type PlateCandidate } from "./plate-normalise";
import { isOnnxOcrReady, readPlateWithOnnx } from "./plate-onnx-ocr";
import { canvasToPlateJpegDataUrl } from "./plate-preprocess";

export type PlateReadSource = "workers_ai" | "on_device";
export type PlateFallbackError = "offline_model_not_ready" | "ocr_failed";

export interface PlateReadOutcome {
  readonly candidates: readonly PlateCandidate[];
  readonly fallbackError?: PlateFallbackError;
  readonly fallbackUsed: boolean;
  readonly source: PlateReadSource;
}

export interface PlateReaderDeps {
  readonly cloudReader?: (
    imageDataUrl: string,
    signal: AbortSignal,
  ) => Promise<readonly PlateCandidate[]>;
  readonly cloudTimeoutMs?: number;
  readonly onDeviceReader?: (
    canvas: HTMLCanvasElement,
  ) => Promise<readonly PlateCandidate[]>;
}

async function defaultCloudReader(
  imageDataUrl: string,
  signal: AbortSignal,
): Promise<readonly PlateCandidate[]> {
  const response = await api<{
    readonly candidates: readonly PlateCandidate[];
    readonly source: "workers_ai";
  }>("/anpr/read", {
    ...jsonBody({ imageDataUrl }),
    method: "POST",
    signal,
  });
  return toCandidates(
    response.candidates.map((item) => ({
      confidence: item.confidence,
      text: item.display,
    })),
  );
}

export async function readNumberPlate(
  cropCanvas: HTMLCanvasElement,
  deps: PlateReaderDeps = {},
): Promise<PlateReadOutcome> {
  const cloudReader = deps.cloudReader ?? defaultCloudReader;
  const onDeviceReader = deps.onDeviceReader ?? readPlateWithOnnx;
  const cloudTimeoutMs = deps.cloudTimeoutMs ?? 15_000;

  const skipCloudOffline =
    deps.cloudReader === undefined &&
    typeof navigator !== "undefined" &&
    navigator.onLine === false;

  if (!skipCloudOffline) {
    const controller = new AbortController();
    let timerId: ReturnType<typeof setTimeout> | undefined;
    try {
      timerId = setTimeout(() => controller.abort(), cloudTimeoutMs);
      const dataUrl = canvasToPlateJpegDataUrl(cropCanvas);
      const candidates = await cloudReader(dataUrl, controller.signal);
      if (candidates.length > 0) {
        return {
          candidates,
          fallbackUsed: false,
          source: "workers_ai",
        };
      }
    } catch {
      // Fall through to on-device Indian plate ONNX fallback.
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }
  }

  try {
    const candidates = await onDeviceReader(cropCanvas);
    return {
      candidates,
      fallbackUsed: true,
      source: "on_device",
    };
  } catch {
    const offline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    const modelNotReady =
      offline && (deps.onDeviceReader !== undefined || !isOnnxOcrReady());
    return {
      candidates: [],
      fallbackError: modelNotReady ? "offline_model_not_ready" : "ocr_failed",
      fallbackUsed: true,
      source: "on_device",
    };
  }
}
