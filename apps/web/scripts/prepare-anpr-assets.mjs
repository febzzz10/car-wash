import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(scriptDir, "..");
const outDir = resolve(webRoot, "public/anpr");
const cacheDir = resolve(webRoot, ".anpr-cache");
const ortDist = resolve(webRoot, "node_modules/onnxruntime-web/dist");

const ORT_FILES = [
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
];

const MODEL_FILENAME = "en_PP-OCRv4_rec_infer.onnx";
const MODEL_SHA256 =
  "5ca59a096cf493d5fd5044b9ccc1bdea9229fbcf656bd76040ff80a00201ee16";
const MODEL_URL =
  "https://huggingface.co/breezedeus/cnocr-ppocr-en_PP-OCRv4/resolve/main/en_PP-OCRv4_rec_infer.onnx";
const cachedModelPath = resolve(cacheDir, MODEL_FILENAME);
const outputModelPath = resolve(outDir, MODEL_FILENAME);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function ensureModelCached() {
  mkdirSync(cacheDir, { recursive: true });
  if (existsSync(cachedModelPath)) {
    const existing = readFileSync(cachedModelPath);
    if (sha256(existing) === MODEL_SHA256) {
      return;
    }
  }
  const response = await fetch(MODEL_URL, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(
      `Failed to download ${MODEL_FILENAME} (${response.status} ${response.statusText}).`,
    );
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actualHash = sha256(bytes);
  if (actualHash !== MODEL_SHA256) {
    throw new Error(
      `Checksum mismatch for ${MODEL_FILENAME}: expected ${MODEL_SHA256}, got ${actualHash}.`,
    );
  }
  writeFileSync(cachedModelPath, bytes);
  console.log(`Cached ${MODEL_FILENAME} (${bytes.byteLength} bytes, sha256 verified)`);
}

async function main() {
  mkdirSync(outDir, { recursive: true });

  for (const filename of ORT_FILES) {
    const src = resolve(ortDist, filename);
    if (!existsSync(src)) {
      throw new Error(`Missing onnxruntime-web asset: ${src}`);
    }
    copyFileSync(src, resolve(outDir, filename));
  }

  await ensureModelCached();
  copyFileSync(cachedModelPath, outputModelPath);
  console.log(`ANPR static assets ready in ${outDir}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
