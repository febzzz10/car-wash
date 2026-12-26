# Mobile ANPR — Phase 1 Architecture

_Date: 2026-12-06 · Phase 1, design only. No application code, schema, dependency, header or Cloudflare config was changed._
_Companions: `mobile-anpr-audit.md` (Phase 0 findings), `mobile-anpr-model-evaluation.md`, `mobile-anpr-testing.md`, `mobile-anpr-cloudflare-cost.md`, `mobile-anpr-implementation-plan.md`._

Legend: **[V]** = verified in this repo or an official source (source noted) · **[A]** = assumption/proposal, unverified until measured.

---

## 1. Scope

**Goal:** an employee points a phone at a vehicle, gets a candidate registration number pre-filled into the New Wash wizard, confirms or corrects it, and continues. Nothing about the existing manual path changes.

**Non-goals (explicit):** image upload or retention, server-side OCR, automatic trust of OCR output, receipt OCR, PWA install, tablet/desktop optimisation, store-and-forward offline queue, ANPR analytics/audit trail, new Cloudflare resources, new database tables.

**Inherited decisions (Phase 0, approved):**

| # | Decision |
| --- | --- |
| 1 | PWA install deferred; browser-first on Android Chrome + iPhone Safari |
| 2 | Models served as Vite static assets, **not** R2 |
| 3 | Detector benchmarked later; **manual crop is the permanent fallback** |
| 4 | CSP widened only by `'wasm-unsafe-eval'`, only if measured as required |
| 5 | No scan image uploaded, no retention |
| 6 | Indian plate photo set supplied by the owner for accuracy measurement |

**Phase 1 recommendation (new, made here):** the MVP ships **manual crop + OCR, with no plate detector at all**. The detector is a separate, optional step after the OCR accuracy baseline exists. Rationale in §6 and in the model evaluation doc — every licence-clean, browser-sized plate detector found today is a text detector, not a plate detector, and manual crop gets the same crop box for free.

---

## 2. Pipeline

```
-- on the phone (nothing leaves the device) ------------------------------

  getUserMedia(facingMode: environment)
      ↓  <video> frame (stream stopped on close)
  captureFrame()            → canvas, max long edge 1280
      ↓
  crop                      → manual box (MVP, always)  |  detector box (optional, later)
      ↓
  preprocess()              → grayscale, upscaled so glyphs ≈24 px, crop ≈96 px tall
      ↓
  ocr()                     → Tesseract.js worker, whitelist A–Z0–9, PSM SINGLE_LINE
      ↓
  toCandidates()            → ranked plate-like strings + confidence
      ↓
  normalizeRegistration()   → existing helper, @washpro/domain
      ↓
  CONFIRM                   → editable input, always shown, never auto-submitted

-- after the employee taps "Use plate" -----------------------------------

  GET /api/v1/customers?search=<display form>     (existing endpoint)
        ▼
  resolve: this customer's vehicle → select it
           another customer's vehicle → offer switch
           no match → NewVehicleDialog pre-filled with the plate
        ▼
  wizard continues at Step 2 (Vehicle). Steps 3–6 unchanged.
```

### Stage contracts

```ts
// pure, unit-tested, no DOM beyond a canvas parameter
interface PlateCandidate {
  readonly display: string;      // "KA 01 AB 1234"  (normalizeRegistration().display)
  readonly search: string;       // "KA01AB1234"      (normalizeRegistration().search)
  readonly confidence: number;   // 0..100, Tesseract mean word confidence
}

interface ScanResult {
  readonly candidates: readonly PlateCandidate[]; // best first, ≤5
  readonly elapsedMs: number;
}

type FrameSource = ImageBitmap | HTMLCanvasElement | HTMLVideoElement;
```

`normalizeRegistration` stays the only normaliser. It is deliberately format-agnostic (audit §3): it does not validate Indian plate grammar, so OCR output is normalised, not policed. **This architecture does not add plate-grammar validation** — a wrong-but-well-formed plate must reach the employee, who is the only authority.

### Hard rules in the pipeline

1. The confirm step is not skippable and has no timeout-based auto-accept.
2. Manual typing is reachable at every failure point, in the same screen.
3. A scan result never mutates data by itself. Only the employee's explicit action does.
4. No `fetch` of the frame, ever. The only network calls are the existing lookup endpoints.

---

## 3. Component boundaries

Proposed layout (files named in the implementation plan; nothing exists yet):

| Unit | Responsibility | Testability |
| --- | --- | --- |
| `lib/plate-capture.ts` | `startCamera`, `stopCamera`, `captureFrame` (canvas + downscale), orientation handling | jsdom with stubbed `getUserMedia`; real camera only on device |
| `lib/plate-preprocess.ts` | `cropToCanvas`, `toOcrGrey` (grayscale + upscale) | pure, unit tests with synthetic canvases |
| `lib/plate-ocr.ts` | lazy-load worker, one `recognise(canvas) → RawOcr` call, dispose, timeout | component test with a stub engine |
| `lib/plate-normalise.ts` | `toCandidates(rawOcr)` → `PlateCandidate[]` | pure, unit tests |
| `components/plate-scanner.tsx` | Dialog: camera → crop → OCR → confirm, all fallback states | Testing Library, stubbed engine |
| `pages/new-wash.tsx` | One "Scan number plate" button in the vehicle step + lookup + selection | existing suite extended |

Nothing is added to `packages/contracts` or `packages/domain`, and no API file changes.

---

## 4. Camera capture

**[V]** The existing `PhotoLocationStep` (`new-wash.tsx:736-915`) already proves `getUserMedia({ facingMode: "environment" })` + `<canvas>` → blob works in production on both platforms. ANPR reuses that pattern and nothing else.

Decisions:

- **Constraints:** `{ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }`. Requesting 1920 rather than 4032 matters: a 12 MP frame is 48 MB of RGBA in memory and iOS Safari will discard or kill the tab **[A]**.
- **Element attributes:** `muted`, `playsInline`, `autoPlay`. Without `playsInline`, iOS Safari opens the native fullscreen player and the crop overlay disappears **[V: iOS behaviour, well documented]**.
- **Capture:** draw the video element into a canvas at its intrinsic size, then downscale to 1280 long edge before cropping. No `drawImage` of the full-resolution frame twice.
- **No `ImageCapture` API:** not available in Safari **[A]**, and its only benefit here is full-resolution stills, which we deliberately don't want.
- **No torch/flash toggle:** `MediaStreamTrack.applyConstraints({ advanced: [{ torch: true }] })` is Chrome-Android-only and undocumented on iOS. Instead the UI tells the employee to move to better light — a documented limitation, not a code path **[A]**.
- **Lifecycle:** stop every track on dialog close, on route change, and on `visibilitychange` to hidden. A live camera indicator left on after closing a wash is a privacy failure.
- **File-upload fallback:** an `<input type="file" accept="image/*" capture="environment">` path exists for "camera won't start". It is the same code after `createImageBitmap`.
- **Orientation:** read `imageOrientation` from `createImageBitmap(blob, { imageOrientation: "from-image" })` where available; on older Safari the `<input>` path already returns upright pixels **[A]**. Never draw a rotated frame to the canvas and hope.

---

## 5. Preprocessing

Deliberately minimal. Tesseract does its own binarisation (Otsu) internally, so hand-rolled thresholding mostly costs time and adds failure modes.

1. **Crop** to the manual box (or detector box), padded ~8% so no glyph is clipped.
2. **Grayscale** into a single-channel canvas.
3. **Upscale** so the crop is ~96 px tall with a minimum 24 px glyph height. Small crops are the single biggest OCR killer; upscaling with `imageSmoothingQuality: "high"` is enough.
4. **No deskew, no adaptive threshold, no morphology** in the MVP. If accuracy measurement shows skew is the dominant error, add rotation via a slider the employee controls (cheap) before adding an algorithm (expensive).

Budget: under 30 ms per frame on a mid-range 2023 Android **[A]**, measured in Phase 3.

---

## 6. Detection (deferred)

**MVP: none.** The employee drags a box over the frozen frame. This is not a compromise — it is the highest-accuracy region proposal available, it needs no model, no licence, no download, and it is the permanent fallback that the detector is measured against.

**Later, optional:** a plate/text detector that proposes one or two boxes; the employee still confirms. Two licence-clean candidates (details in the model evaluation doc):

| Candidate | Licence | Size | Verdict |
| --- | --- | --- | --- |
| PP-OCRv5 mobile text detection | Apache-2.0 **[V]** | 4.48 MiB Paddle params **[V]** (ONNX export required, ~similar size) | Best fit: already part of the OCR stack, finds text regions, needs no plate-specific training |
| NanoDet-Plus | Apache-2.0 **[V]** | ~1–4 MiB | Architecture is fine; **no plate-trained weights with a verifiable licence exist today** |
| YOLOv8/v11 plate fine-tunes | base **AGPL-3.0 [V]** | 11.7 MiB (one example) **[V]** | **Blocked.** A `mit` tag on a YOLOv8 fine-tune does not cure Ultralytics' AGPL on the weights |

Shipping a detector is a Phase 2+ decision gated on measured accuracy, not on availability.

---

## 7. OCR runtime

**[V] Runtime:** `tesseract.js` 7.0.0 (Apache-2.0) + `tesseract.js-core` 6.1.2 (Apache-2.0), LSTM engine, English data.

Why this one for the MVP: it is a self-contained npm package with no model conversion step, no tensor/CTC post-processing code, and a small download; it runs single-threaded without `SharedArrayBuffer`, so no COOP/COEP change is needed.

**Self-hosting is mandatory, not optional.** **[V]** `tesseract.js` v7 `defaultOptions.js` points `workerPath` at `https://cdn.jsdelivr.net/...`. Left alone, that breaks `script-src 'self'` and `connect-src 'self'`, and adds a third-party supply-chain dependency at runtime. All three paths are therefore overridden to same-origin:

```ts
createWorker("eng", OEM.LSTM_ONLY, {
  workerPath: "/anpr/worker-v7.min.js",
  corePath: "/anpr/core-v6",          // directory; runtime picks simd-lstm build
  langPath: "/anpr/lang",             // eng.traineddata.gz
  workerBlobURL: false,               // see §9 — removes the blob: need entirely
  cacheMethod: "none",                // no IndexedDB cache; HTTP cache does the job
  gzip: true,
});
```

**[V]** `workerBlobURL: false` is proven from source: `src/worker/browser/spawnWorker.js` uses `new Worker(workerPath)` when the flag is false, and only wraps `importScripts` in a `Blob` when it is true.

**Runtime discipline:**

- One worker per dialog, lazily created on first scan, reused for retries, terminated on unmount. Never a worker per keystroke.
- One page-segmentation mode: `PSM.SINGLE_LINE` (`7`).
- Whitelist `ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`. Indian plates are Latin-script; anything else is noise.
- 12 s hard timeout (`Promise.race`), then `terminate()` and offer manual entry. A hung worker on a suspended tab must not wedge the wizard.
- One recognition per tap. No automatic second pass with an inverted image: it doubles battery and latency for an unmeasured gain. "Try again" is a button.

---

## 8. Confidence and confirmation

Tesseract returns per-word confidence 0–100. **It is a model score, not a probability of correctness**, and it is not calibrated. It is used for ordering and for tone, never for decisions.

| Mean confidence | Behaviour |
| --- | --- |
| ≥ 75 | Plate pre-filled in the confirm input, "Looks right — check it" helper |
| 45–74 | Plate pre-filled, amber warning "Low confidence — check every character" |
| < 45 | Input left empty, warning "Couldn't read reliably — type the plate" |

Regardless of band:

- The input is focused and fully editable; the employee may select-all and retype.
- Nothing is looked up until "Use plate" is pressed.
- The confirm dialog shows the cropped image beside the input so the employee can compare glyph by glyph. This is the cheapest accuracy intervention available.
- No plate is ever stored, logged, queued, or sent anywhere by the confirm step.

---

## 9. CSP analysis (least permissive)

Current header **[V]** (`apps/web/public/_headers`):

```
default-src 'self'; base-uri 'self'; connect-src 'self'; font-src 'self';
form-action 'self'; frame-ancestors 'none'; img-src 'self' blob: data:;
media-src 'self' blob:; object-src 'none'; script-src 'self';
style-src 'self'; upgrade-insecure-requests
```

### Required change: exactly one token

```
script-src 'self' 'wasm-unsafe-eval'
```

- WebAssembly compilation is refused by CSP unless `'wasm-unsafe-eval'` (or `'unsafe-eval'`) is present **[V: CSP3 `wasm-unsafe-eval`]**. `Tesseract.js` compiles wasm in a worker, and the policy applies to the worker global too.
- `'wasm-unsafe-eval'` **does not** permit `eval()` or `new Function(string)`. An XSS that could not already run code still cannot; the widening is limited to compiling wasm bytes the page already possesses. That is the entire reason this token exists as a separate, narrower alternative to `'unsafe-eval'`.
- `'unsafe-eval'` is explicitly rejected — it would hand an XSS the full string-to-code primitive.

### Not required, and therefore not added

| Directive | Why it is not needed |
| --- | --- |
| `worker-src 'self'` | Already effective: absent `worker-src`, workers fall back to `default-src 'self'`. Adding it changes nothing functionally; it is at most documentation. **Omit it.** |
| `worker-src blob:` | Only needed if `workerBlobURL` stays `true`. **[V]** Source shows `false` uses `new Worker(sameOriginUrl)`. Do not weaken the policy to avoid one option. |
| `script-src blob:` | Not needed; no script is created from a blob. |
| `connect-src` widening | Not needed. Worker script, core, and language data are all same-origin. |
| `img-src`/`media-src` widening | Not needed. `blob:` and `data:` are already allowed. |
| `Cross-Origin-Embedder-Policy` + `Cross-Origin-Opener-Policy: require-corp` | Only `SharedArrayBuffer` and multi-threaded wasm need cross-origin isolation. We run single-threaded. Enabling COEP is a site-wide change that would break any future third-party embed and is **not** justified by an unmeasured speed gain. |
| `wasm-unsafe-eval` on a separate route | A path-scoped CSP variant would need a separate HTML entry point and would fragment the app. One policy, one line, documented. |

### Blast radius and rollback

- One line in `apps/web/public/_headers`, applying to the whole SPA.
- Rollback = delete the token; the scanner stops working, everything else is unaffected. No data migration, no API change.
- Verification: load the app with DevTools console open, run one scan on device, confirm **zero** CSP violation reports; then temporarily remove the token and confirm the scan fails with a wasm compilation error (proves the token is doing real work and the test is meaningful).

---

## 10. Model delivery and caching

**[V] Corrected finding (Phase 0 assumption now disproved):** `_headers` sets `Cache-Control: no-store` on `/*`, and only `/assets/*` is immutable. Files placed in `public/` are copied to the site root, so `/anpr/*` **would be re-downloaded on every page load** — the exact opposite of "download once per device".

Two ways out; choose the smaller:

1. **Two lines in `_headers`** (chosen):
   ```
   /anpr/*
     Cache-Control: public, max-age=31536000, immutable
   ```
   with versioned filenames (`worker-v7.min.js`, `core-v6/…`, `lang/eng.traineddata.gz`). Model bumps = new filenames = automatic cache bust.
2. Emit through the bundler into `/assets/*` via `assetsInclude: ["**/*.wasm"]` + imports. Hash-named for free, but adds Vite config surface and import plumbing for binary files.

Cost of option 1: Safari's HTTP cache may still evict a 2.8 MiB entry under storage pressure; a re-download is a static-asset request (free, see cost doc), so the downside is bandwidth only.

**[V] Model files:** the tesseract language data comes from the npm package `@tesseract.js-data/eng` (MIT packaging; `eng.traineddata` itself is Apache-2.0 tessdata) — `4.0.0_best_int/eng.traineddata.gz` is **2.82 MiB**, versus 10.42 MiB for the full `best` model and 22.4 MiB for `tessdata` best. Use the integer model. Total first-scan download:

| File | Size **[V]** |
| --- | --- |
| `worker-v7.min.js` | 0.11 MiB |
| `core-v6` simd-lstm wasm | 2.74 MiB |
| `eng.traineddata.gz` (best_int) | 2.82 MiB |
| **Total, first scan** | **≈ 5.7 MiB** |

Copied from `node_modules` at build time by a small script; no binary is committed and no build-time network call is made.

---

## 11. Employee flow and failure matrix

Entry point: **Step 2 "Vehicle"** (`new-wash.tsx:403`, code index `step === 1`) — a secondary "Scan number plate" button beside "Add vehicle". Step 1 already has the customer chosen, which is what the lookup needs.

> Step numbering in these docs is the UI's 1-based numbering: 1 Customer, 2 Vehicle, 3 Assign, 4 Live photo & location, 5 Services, 6 Review. The Phase 0 audit referred to the same steps by their 0-based code index (`step === 0` … `step === 5`), so "audit Step 1" is "Step 2" here.

After confirmation the plate is resolved with **one existing call**: `GET /api/v1/customers?search=<display>` **[V]** — it already normalises the query with `normalizeRegistration` and returns `matching_registrations` for exact vehicle matches (`customers.ts:91-113,166-186`).

| Lookup outcome | UI behaviour |
| --- | --- |
| 1 customer, plate is one of their vehicles | that vehicle is selected, dialog closes, wizard stays on Step 2 |
| 1 customer, plate belongs to another customer | "This plate belongs to <customer name>" + "Switch customer" (returns to Step 1 with the name pre-filled) |
| Several customers | a short picker list, newest visit first (existing ordering) |
| No customer | `NewVehicleDialog` opens pre-filled with the plate and the current customer |
| Request fails | toast error, the confirm dialog stays open, manual selection still available |

**Known endpoint behaviour that the UI must state honestly [V]:** `customers?search=` filters `status = 'ACTIVE'`. A plate owned by a deactivated customer returns nothing, and the flow falls through to "no customer" → `NewVehicleDialog` → the API rejects the duplicate with its existing `UNIQUE` conflict error. The dialog surfaces that error as-is ("A vehicle with this registration already exists"). Do **not** add a status override to the search endpoint for ANPR.

**Interaction with the mandatory evidence step:** unchanged. Step 4 ("Live photo & location") still requires a fresh live photo (challenge nonce) and a reverse-geocoded place. An ANPR capture is a different frame at a different step and cannot satisfy, bypass, or pre-fill it.

| Failure | Detection | Fallback |
| --- | --- | --- |
| No camera permission / no camera | `getUserMedia` rejects | file upload + manual entry, message names the permission |
| Insecure context | `navigator.mediaDevices` undefined | manual entry only (production is HTTPS **[V]**) |
| Worker fails to start / model 404 | worker `error` event, fetch 404 | manual entry; a single retry on reopen |
| OCR timeout (12 s) | `Promise.race` | worker terminated, manual entry |
| Tab suspended mid-scan (screen lock, call) | `visibilitychange` | dialog returns to the frozen-frame state; no partial result is used |
| iOS memory pressure / tab reload | page reload | the wizard draft already restores the saved step and its data **[V]**; scan state is intentionally not drafted |
| Low confidence | band < 45 | empty input + warning |
| Offline | `navigator.onLine` false | scanner still works (all assets cached); lookup fails with the existing network error; manual entry continues |

---

## 12. Data handling

| Item | Where it lives | Lifetime |
| --- | --- | --- |
| Camera stream | `MediaStream` in the dialog | stopped on close/hide |
| Captured frame, crop, upscaled OCR canvas | canvases in the dialog | GC'd on close; explicitly zero-width'd to free iOS memory |
| OCR text | component state | discarded on close |
| Confirmed plate | the wizard's vehicle selection | normal wizard state, identical to typing it |
| Uploaded copy of the scan | **nowhere** | never sent |
| Logs / audit rows | none | no `console.log`, no `auditStatement` |

`wizard-draft.ts` is untouched: a scan is not persisted, so a reload mid-scan loses the scan and nothing else.

---

## 13. Security review

| Concern | Position |
| --- | --- |
| New attack surface | A wasm engine and a worker executing model files from our own origin. No new network origin, no new API route, no new permission, no new secret. |
| Supply chain | `tesseract.js@7.0.0` and `tesseract.js-core@6.1.2` pinned exactly in `apps/web/package.json` (lockfile integrity); assets copied from `node_modules` at build, never fetched at runtime. No CDN. |
| CSP weakening | `'wasm-unsafe-eval'` only. Cannot evaluate strings. Documented in `docs/SECURITY.md` when shipped, with the negative test from §9. |
| Model integrity | Served from the same Worker version as the app; a deploy is atomic, hashed by filename version. Subresource Integrity is not applicable to `Worker` scripts, so version-pinned filenames + immutable cache are the control. |
| Tenant isolation | Unchanged: the lookup is an existing org-scoped endpoint behind `requireSession` + `customers.read`. The client never sends an organisation id. |
| Privacy | No image leaves the device, so no PII is added to D1/R2/KV. Plate text is memorised, not transmitted, until the employee confirms and the lookup runs. |
| Authorization | A user who cannot read customers today still cannot: the scan button is hidden without `customers.read`, and the endpoint enforces it regardless. |
| Misidentification | The employee confirms. No automated action is taken from OCR output. |

---

## 14. Alternatives rejected

| Alternative | Why rejected |
| --- | --- |
| Server-side OCR in the Worker | Violates the on-device requirement; adds upload, retention, cost and a new paid/limited inference dependency. |
| Cloud OCR API (paid) | Explicitly out of scope (no paid OCR/AI). |
| Reuse `/uploads/photo` to keep scans | Adds R2 writes and retention for zero product value in the MVP; also entangles the challenge-nonce wash-photo evidence path. |
| YOLOv8/YOLO11 plate detectors | AGPL-3.0 weights **[V]**; distributing them inside a proprietary SPA is a licence problem, not a technical one. |
| Auto-detect without manual crop | Removes the reliable fallback and makes accuracy depend on an unmeasurable detector. |
| Multi-threaded OCR via COEP | Site-wide header change for an unmeasured gain; single-threaded is the baseline. |
| Persisting scan state in the wizard draft | Drafts are restored across reloads and would carry a stale plate into a different customer's wash. |
| New `/vehicles/lookup?registration=` endpoint | The existing customers search already does exact-registration lookup with the right normaliser and tenant scoping. |

---

## 15. Open questions for Phase 2 approval

1. Approve the one-token CSP change (`script-src 'self' 'wasm-unsafe-eval'`) plus the two-line `/anpr/*` cache rule.
2. Approve `tesseract.js@7.0.0` as the only new runtime dependency.
3. Confirm the entry point: Step 2 "Vehicle" (recommended) versus Step 1 customer search.
4. Confirm that manual crop (no detector) is acceptable for the MVP.
5. Supply the Indian plate photo set and the two test devices, or accept that accuracy stays unmeasured and the feature ships as "assistive, unmeasured".
