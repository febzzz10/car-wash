export interface CropBox {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export interface PixelRect {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export const DEFAULT_CAR_CROP: CropBox = {
  height: 0.28,
  width: 0.78,
  x: 0.11,
  y: 0.36,
};

export const DEFAULT_BIKE_CROP: CropBox = {
  height: 0.44,
  width: 0.62,
  x: 0.19,
  y: 0.28,
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function resolveCropRect(
  frameWidth: number,
  frameHeight: number,
  box: CropBox,
  padRatio = 0.08,
): PixelRect {
  const safeW = Math.max(1, Math.round(frameWidth));
  const safeH = Math.max(1, Math.round(frameHeight));
  const x = clamp01(box.x) * safeW;
  const y = clamp01(box.y) * safeH;
  const w = Math.max(1, clamp01(box.width) * safeW);
  const h = Math.max(1, clamp01(box.height) * safeH);
  const padX = w * Math.max(0, padRatio);
  const padY = h * Math.max(0, padRatio);

  const left = Math.max(0, Math.floor(x - padX));
  const top = Math.max(0, Math.floor(y - padY));
  const right = Math.min(safeW, Math.ceil(x + w + padX));
  const bottom = Math.min(safeH, Math.ceil(y + h + padY));

  return {
    height: Math.max(1, bottom - top),
    width: Math.max(1, right - left),
    x: left,
    y: top,
  };
}

export function isLikelyTwoLinePlate(width: number, height: number): boolean {
  if (width <= 0 || height <= 0) return false;
  return height / width > 0.45;
}

export function computePaddleInputWidth(
  sourceWidth: number,
  sourceHeight: number,
  targetHeight = 48,
  maxWidth = 320,
): number {
  if (sourceWidth <= 0 || sourceHeight <= 0) return targetHeight;
  const ratio = sourceWidth / sourceHeight;
  const scaled = Math.ceil(targetHeight * ratio);
  return Math.max(16, Math.min(maxWidth, scaled));
}

export function buildPaddleRecTensor(
  imageData: ImageData,
  targetHeight = 48,
  maxWidth = 320,
): {
  readonly data: Float32Array;
  readonly dims: readonly [1, 3, number, number];
} {
  const srcW = Math.max(1, imageData.width);
  const srcH = Math.max(1, imageData.height);
  const outW = computePaddleInputWidth(srcW, srcH, targetHeight, maxWidth);
  const outH = targetHeight;
  const planeSize = outH * outW;
  const data = new Float32Array(3 * planeSize);
  const pixels = imageData.data;

  // Bilinear-free fast nearest-neighbour sampling into normalized CHW [-1, 1].
  for (let y = 0; y < outH; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / outH));
    for (let x = 0; x < outW; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor((x * srcW) / outW));
      const srcIdx = (sy * srcW + sx) * 4;
      const dstIdx = y * outW + x;
      const r = pixels[srcIdx] ?? 0;
      const g = pixels[srcIdx + 1] ?? 0;
      const b = pixels[srcIdx + 2] ?? 0;
      // PaddleOCR expects OpenCV BGR channel order normalized to [-1, 1].
      data[dstIdx] = (b / 255 - 0.5) / 0.5;
      data[planeSize + dstIdx] = (g / 255 - 0.5) / 0.5;
      data[2 * planeSize + dstIdx] = (r / 255 - 0.5) / 0.5;
    }
  }

  return { data, dims: [1, 3, outH, outW] };
}

function sourceDimensions(
  source: HTMLVideoElement | ImageBitmap | HTMLCanvasElement,
): { readonly height: number; readonly width: number } {
  if ("videoWidth" in source) {
    return { height: source.videoHeight, width: source.videoWidth };
  }
  return { height: source.height, width: source.width };
}

export function downscaleToCanvas(
  source: HTMLVideoElement | ImageBitmap | HTMLCanvasElement,
  maxEdge = 1280,
): HTMLCanvasElement {
  const { height, width } = sourceDimensions(source);
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const scale = Math.min(1, maxEdge / Math.max(safeW, safeH));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(safeW * scale));
  canvas.height = Math.max(1, Math.round(safeH * scale));
  const ctx = canvas.getContext("2d");
  if (ctx !== null) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

export function cropPlateCanvas(
  source: HTMLCanvasElement,
  box: CropBox,
  padRatio = 0.08,
): HTMLCanvasElement {
  const rect = resolveCropRect(source.width, source.height, box, padRatio);
  const canvas = document.createElement("canvas");
  canvas.width = rect.width;
  canvas.height = rect.height;
  const ctx = canvas.getContext("2d");
  if (ctx !== null) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      source,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      0,
      0,
      rect.width,
      rect.height,
    );
  }
  return canvas;
}

export function sliceHorizontalCanvas(
  source: HTMLCanvasElement,
  startRatio: number,
  endRatio: number,
): HTMLCanvasElement {
  const y0 = Math.max(0, Math.floor(source.height * startRatio));
  const y1 = Math.min(source.height, Math.ceil(source.height * endRatio));
  const h = Math.max(1, y1 - y0);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, source.width);
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx !== null) {
    ctx.drawImage(source, 0, y0, canvas.width, h, 0, 0, canvas.width, h);
  }
  return canvas;
}

export function canvasToPlateJpegDataUrl(
  canvas: HTMLCanvasElement,
  maxWidth = 640,
  quality = 0.82,
): string {
  const scale = Math.min(1, maxWidth / Math.max(1, canvas.width));
  if (scale >= 1) {
    return canvas.toDataURL("image/jpeg", quality);
  }
  const resized = document.createElement("canvas");
  resized.width = Math.max(1, Math.round(canvas.width * scale));
  resized.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = resized.getContext("2d");
  if (ctx !== null) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, resized.width, resized.height);
  }
  return resized.toDataURL("image/jpeg", quality);
}
