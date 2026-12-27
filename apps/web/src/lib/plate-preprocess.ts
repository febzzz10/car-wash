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

export const FAST_PLATE_HEIGHT = 64;
export const FAST_PLATE_WIDTH = 160;
export const FAST_PLATE_PAD_VALUE = 114;

export function buildFastPlateTensor(
  imageData: ImageData,
  targetHeight = FAST_PLATE_HEIGHT,
  targetWidth = FAST_PLATE_WIDTH,
  padValue = FAST_PLATE_PAD_VALUE,
): {
  readonly data: Uint8Array;
  readonly dims: readonly [1, number, number, 1];
} {
  const srcW = Math.max(1, imageData.width);
  const srcH = Math.max(1, imageData.height);
  const scale = Math.min(targetWidth / srcW, targetHeight / srcH);
  const newW = Math.max(1, Math.min(targetWidth, Math.round(srcW * scale)));
  const newH = Math.max(1, Math.min(targetHeight, Math.round(srcH * scale)));
  const offsetX = Math.floor((targetWidth - newW) / 2);
  const offsetY = Math.floor((targetHeight - newH) / 2);

  const pixels = imageData.data;
  const gray = new Float32Array(srcW * srcH);
  for (let i = 0; i < srcW * srcH; i += 1) {
    const r = pixels[i * 4] ?? 0;
    const g = pixels[i * 4 + 1] ?? 0;
    const b = pixels[i * 4 + 2] ?? 0;
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  const data = new Uint8Array(targetHeight * targetWidth);
  data.fill(Math.max(0, Math.min(255, Math.round(padValue))));

  for (let dy = 0; dy < newH; dy += 1) {
    const sy = ((dy + 0.5) * srcH) / newH - 0.5;
    const sy0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const sy1 = Math.max(0, Math.min(srcH - 1, sy0 + 1));
    const wy = Math.max(0, Math.min(1, sy - sy0));

    for (let dx = 0; dx < newW; dx += 1) {
      const sx = ((dx + 0.5) * srcW) / newW - 0.5;
      const sx0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const sx1 = Math.max(0, Math.min(srcW - 1, sx0 + 1));
      const wx = Math.max(0, Math.min(1, sx - sx0));

      const v00 = gray[sy0 * srcW + sx0] ?? 0;
      const v01 = gray[sy0 * srcW + sx1] ?? 0;
      const v10 = gray[sy1 * srcW + sx0] ?? 0;
      const v11 = gray[sy1 * srcW + sx1] ?? 0;
      const top = v00 * (1 - wx) + v01 * wx;
      const bottom = v10 * (1 - wx) + v11 * wx;
      const val = top * (1 - wy) + bottom * wy;
      data[(offsetY + dy) * targetWidth + (offsetX + dx)] = Math.max(
        0,
        Math.min(255, Math.round(val)),
      );
    }
  }

  return { data, dims: [1, targetHeight, targetWidth, 1] };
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
