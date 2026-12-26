# Mobile ANPR — Model and Runtime Evaluation

_Date: 2026-12-06 · Phase 1, evaluation only. **Nothing was downloaded, converted, installed or integrated.** Every size and licence below was read from the package registry, the model repository, or the licence file itself on 2026-12-06._

Legend: **[V]** = verified from the cited source today · **[A]** = estimate or unverified claim.

## 0. Selection rules used

1. **Licence first, then size, then accuracy.** A model that cannot legally ship inside a proprietary web app is not a candidate, whatever its numbers.
2. **No runtime dependency on a third-party origin.** Everything is served from our own Worker.
3. **Single-threaded wasm is the baseline.** No `SharedArrayBuffer`, no COOP/COEP.
4. **Accuracy claims without an authorised dataset are not claims.** Every accuracy figure an upstream project publishes is about its own data, not Indian plates.

---

## 1. Runtime candidates

### 1.1 Tesseract.js — **selected for the MVP**

| Property | Value |
| --- | --- |
| Package / version | `tesseract.js` **7.0.0** **[V]** (npm registry) |
| Licence | **Apache-2.0** **[V]** |
| Core | `tesseract.js-core` **6.1.2**, **Apache-2.0** **[V]** |
| Browser build sizes | `worker.min.js` 0.11 MiB; core `tesseract-core-simd-lstm.wasm` **2.74 MiB** (non-threaded LSTM build) **[V]** |
| Language data | `@tesseract.js-data/eng` 1.0.0 (MIT packaging; data Apache-2.0): `4.0.0_best_int/eng.traineddata.gz` **2.82 MiB** **[V]** (full `best` 10.42 MiB, `tessdata` best 22.4 MiB) |
| Total first-scan download | **≈ 5.7 MiB** |
| Threading | Single-threaded build; **no `SharedArrayBuffer`, no COOP/COEP** **[V]** |
| Safari / Chrome | Runs on both; wasm + a same-origin worker only **[A: not yet run on either device]** |
| CSP requirements | `script-src 'wasm-unsafe-eval'`; **no** `worker-src blob:` if `workerBlobURL: false` **[V: source]** |
| Integration cost | Lowest: one npm package, no conversion, no tensor code |
| Indian plate support | Indirect. It is a general printed-text LSTM. The `eng` model includes A–Z/0–9; accuracy on plates depends entirely on crop quality and is **unmeasured** |
| Known limits | No perspective correction; struggles with low contrast, glare, dirt, and Devanagari; misreads `0/O`, `1/I`, `5/S`, `8/B`; confidence is not calibrated |

**Why it wins the MVP:** it is the only candidate that is simultaneously licence-clean, ≤6 MiB, integration-cheap, and dependency-free of model conversion. Its accuracy is unknown in this domain — which is why the confirm step exists and why §4 sets a measurement gate before anything else ships.

### 1.2 onnxruntime-web — **deferred, needed only if PP-OCR is adopted**

| Property | Value |
| --- | --- |
| Package / version | `onnxruntime-web` **1.31.1** **[V]** |
| Licence | **MIT** **[V]** |
| Bundle sizes | `ort.wasm.bundle.min.mjs` 0.07 MiB **[V]** |
| Wasm binaries | `ort-wasm-simd-threaded.wasm` **14.16 MiB**; `.jspi` 17.09 MiB; `.jsep` (WebGPU) **28.15 MiB** **[V]** (pre-compression; brotli/gzip typically ~⅓) |
| Threading | `numThreads > 1` requires `SharedArrayBuffer`, i.e. cross-origin isolation (COOP `same-origin` + COEP `require-corp`) **[V: platform requirement]** → **single-threaded here**, so no COEP |
| WebGPU | Optional execution provider; feature-detect, never assume **[V: bundle exists, device support unverified]** |
| Integration cost | Medium: model conversion, tensor layout, normalisation, CTC/argmax post-processing |
| Verdict | Not in the MVP. It is the delivery vehicle for PP-OCR *if* Tesseract accuracy proves insufficient |

**Cost note:** adopting ORT adds ~14 MiB of runtime on top of ~5–20 MiB of models — a 3–4× larger first-use download than the Tesseract MVP. That is the real reason to defer it, not the licence.

### 1.3 OpenCV.js — rejected

Apache-2.0 **[V]**, but a ~9 MiB wasm build whose only unique value here would be contour-based plate detection, a technique that fails on cluttered backgrounds and needs the same manual crop as its fallback **[A]**. Adds weight without removing a dependency. Rejected.

---

## 2. Plate-detection candidates

| # | Model / source | Licence | Size | Browser fit | Indian plates | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| D0 | **Manual crop (no model)** | n/a | 0 | perfect | n/a | **Selected for MVP** |
| D1 | **PP-OCRv5 mobile text detection** (`PaddlePaddle/PP-OCRv5_mobile_det`) | **Apache-2.0 [V]** | 4.48 MiB Paddle params **[V]** | ONNX export via `paddle2onnx` → ORT-web **[A]** | Detects text regions generically — includes plates, plus badges/stickers | **Challenger.** Same stack as OCR challenger; only viable if PP-OCR is adopted anyway |
| D2 | **NanoDet-Plus** (`RangiLyu/nanodet`) | **Apache-2.0 [V]** | ~1–4 MiB typical **[A]** | Clean ONNX, ORT-web friendly | **No plate-trained weights with a verifiable licence found** | Architecture approved, weights do not exist → not shippable today |
| D3 | YOLOS-small plate fine-tune (`onnx-community/…-ONNX`) | Base `hustvl/yolos-small` Apache-2.0, but **the fine-tune and the ONNX repo carry no licence tag [V]** | `model_int8.onnx` **54.28 MiB**, fp16 58.80 MiB **[V]** | Runs, but 3–10× too heavy for a phone-first first-load | Unknown | Rejected: size + unstated licence |
| D4 | DETR-ResNet-50 plate fine-tune (`parkvision/license-plate-detection-detr`) | `mit` (self-declared) **[V]** | `pytorch_model.bin` **158.90 MiB [V]** | No (needs conversion, still huge) | Unknown | Rejected: size |
| D5 | YOLOv8 plate fine-tune (e.g. `ml-debi/yolov8-license-plate-detection`) | Tagged `mit`, but **base Ultralytics YOLOv8 is AGPL-3.0 [V]** | `best.onnx` **11.67 MiB [V]** | Good | Unknown | **Blocked on licence** |

### The licence trap (the most important finding in this document)

**Ultralytics YOLOv8/YOLO11 weights are AGPL-3.0 [V: `ultralytics/ultralytics/LICENSE`].** Hosting a fine-tuned YOLOv8 `.onnx` in a public SPA is distributing a derivative of AGPL code, which would oblige us to offer the corresponding source under AGPL to every user of the app.

Self-declared Hugging Face licence tags do not cure this. Concrete evidence from today:

- `yasirfaizahmed/license-plate-object-detection` declares tag `apache-2.0` **and** `base_model: Ultralytics/YOLOv8` in the same card **[V]**.
- `ml-debi/yolov8-license-plate-detection` declares `mit` with a `best.onnx` **[V]**.

Both are the same legal problem with a friendlier label. **Rule for this project: a detector derived from an AGPL base is listed as AGPL regardless of its repository tag, and is not shipped without a commercial Ultralytics licence.** If that licence is ever purchased, D5 becomes the cheapest viable detector (11.7 MiB, already ONNX).

### What "detector" would actually buy us

Manual crop already gives a pixel-accurate plate box. A detector's value is convenience (faster captures, hands-free operation), not accuracy. That is why the MVP omits it: it is a UX optimisation whose only licence-clean implementations need model work we cannot verify today.

---

## 3. OCR candidates

| # | Model / source | Licence | Size | Browser fit | Notes | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| O1 | **Tesseract.js + eng (best_int)** | Apache-2.0 **[V]** | 5.7 MiB total **[V]** | Direct | General printed text, whitelist A–Z0–9 | **Selected for MVP** |
| O2 | **PP-OCRv5 mobile rec** (`PaddlePaddle/PP-OCRv5_mobile_rec`) | **Apache-2.0 [V]** | 15.70 MiB fp32 Paddle params **[V]**; int8 quantisation typically ~4 MiB **[A]** | ONNX export + ORT-web single-threaded **[A]** | Scene-text CRNN/CTC; strong on photographed text; needs a CTC decoder we would write | **Challenger.** Adopt only if it measurably beats O1 on the same dataset |
| O3 | PP-OCRv4 mobile rec | Apache-2.0 **[V]** | 10.27 MiB **[V]** | Same as O2 | Older, smaller; O2 preferred unless O3 benchmarks better | Not needed |
| O4 | Awiros `anpr-ocr` | **Apache-2.0 [V]** | `model.safetensors` **142.53 MiB [V]** | No — PyTorch weights, needs export + quantisation; still tens of MiB | Only Indian-ANPR-specific permissively-licensed artefact found | **Rejected for browser.** Not browser-sized; record it as a future reference for architecture, not as a dependency |
| O5 | TrOCR plate fine-tunes (e.g. `trocr-base-printed_license_plates_ocr`) | Mostly unspecified or `other` **[V]** | TrOCR-base ≈ 334 MB fp32 **[A]** | No | Encoder-decoder, slow on CPU, needs ONNX + quantisation | Rejected: size, licence, latency |
| O6 | EasyOCR | Apache-2.0 | ~100 MB + PyTorch | No | Python-first, detection+recognition | Rejected: not a browser stack |

**O2 vs O1 — the honest comparison we cannot make yet:** PP-OCR is trained on photographed scene text, which is closer to a plate photo than Tesseract's scanned-document bias, so it is *likely* better **[A]**. But it costs ~4× the download, needs ONNX conversion and a CTC decoder (~150 lines of new, test-hardened code), and would be unverifiable on Indian plates until the dataset exists. Sequence: measure O1 → only then decide.

---

## 4. Recommendation and decision gates

| Gate | Condition | Decision |
| --- | --- | --- |
| G0 (now) | Nothing integrated | MVP scope: O1 + manual crop, D0 only |
| G1 (Phase 3, after the owner's dataset exists) | O1 exact-match rate on a held-out set, per condition (daylight / night / glare / angled / dirty) | If ≥ the agreed bar → ship. If not → G2 |
| G2 | O2 (and optionally O3) measured on the **same** held-out set via ORT-web | Adopt O2 only if it beats O1 by a margin that justifies +4 MiB download and the extra decoder code |
| G3 | After OCR is stable, if captures need to be hands-free | Evaluate D1 (already in the O2 stack) or D2 with newly trained licence-clean weights. Never D5 without a commercial licence |

**Proposed bars are proposals, not results** — see `mobile-anpr-testing.md` §5. No accuracy number in this document is a measurement.

---

## 5. Licensing obligations of the selected stack

| Component | Licence | Obligation we accept |
| --- | --- | --- |
| `tesseract.js` 7.0.0 | Apache-2.0 **[V]** | Ship the licence text; retain notices |
| `tesseract.js-core` 6.1.2 | Apache-2.0 **[V]** | Same |
| `eng.traineddata` (best_int) | Apache-2.0 tessdata **[V]** | Same |
| `@tesseract.js-data/eng` 1.0.0 | MIT **[V]** | Attribution in the third-party notice |
| Tesseract engine itself | Apache-2.0 | Same |

No copyleft obligation, no source-disclosure obligation, no attribution requirement visible to end users (a `THIRD_PARTY_NOTICES` entry in the repo and a line in `docs/SECURITY.md` is sufficient and is our own choice).

**Explicitly excluded from the repo and the build:** any Ultralytics-derived weights, any model with `no licence`/`other`/unstated terms, and any artefact whose provenance cannot be reproduced from a pinned URL + hash.

---

## 6. What remains unknown

| Unknown | Why it matters | How it gets resolved |
| --- | --- | --- |
| Real accuracy of O1 on Indian plates | The whole feature's value | Owner's dataset + the protocol in the testing doc |
| Per-scan latency on a low-end Android | Usability; 3 s is the practical ceiling | Device measurement |
| iOS Safari memory behaviour at 2.74 MiB wasm + 2 MP canvases | Crash risk on older iPhones | Device measurement |
| Whether PP-OCR beats O1 enough to justify 4× download | Determines whether ORT-web is ever added | G2 measurement |
| Whether a licence-clean plate detector can be obtained | Determines whether auto-detect ever ships | D2 weights + training data, or a commercial Ultralytics licence |
| Cloudflare asset behaviour for 2.8 MiB `.wasm` (compression, cache) | First-load time on mobile data | Phase 3 measurement on a deployed preview |
