import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(scriptDir, "..");
const outDir = resolve(webRoot, "public/anpr");
const modelsDir = resolve(webRoot, "anpr-models");
const ortDist = resolve(webRoot, "node_modules/onnxruntime-web/dist");

const ORT_FILES = [
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
];

const MODEL_FILENAME = "indian_plate_cct_s.onnx";
const MODEL_SHA256 =
  "0dab4e773fe22ec4152db9c47c078be133233990248b5ea5b8fa2fd49c7c5fe7";
const STALE_MODEL_FILENAME = "en_PP-OCRv4_rec_infer.onnx";

const sourceModelPath = resolve(modelsDir, MODEL_FILENAME);
const outputModelPath = resolve(outDir, MODEL_FILENAME);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function main() {
  mkdirSync(outDir, { recursive: true });

  for (const filename of ORT_FILES) {
    const src = resolve(ortDist, filename);
    if (!existsSync(src)) {
      throw new Error(`Missing onnxruntime-web asset: ${src}`);
    }
    copyFileSync(src, resolve(outDir, filename));
  }

  if (!existsSync(sourceModelPath)) {
    throw new Error(`Missing trained ONNX model: ${sourceModelPath}`);
  }
  const actualHash = sha256(readFileSync(sourceModelPath));
  if (actualHash !== MODEL_SHA256) {
    throw new Error(
      `Checksum mismatch for ${MODEL_FILENAME}: expected ${MODEL_SHA256}, got ${actualHash}.`,
    );
  }
  copyFileSync(sourceModelPath, outputModelPath);

  // Remove old generic PaddleOCR model if left over from previous builds.
  rmSync(resolve(outDir, STALE_MODEL_FILENAME), { force: true });

  console.log(`ANPR static assets ready in ${outDir} (${MODEL_FILENAME} verified)`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
