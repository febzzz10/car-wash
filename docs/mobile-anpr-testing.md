# Mobile ANPR — Testing and Validation Plan

_Date: 2026-12-06 · Phase 1, plan only. No test was written and no device was touched._

Legend: **[V]** = verified in this repo today · **[A]** = proposal/estimate · **[M]** = must be measured; number is currently unknown.

Everything in §5 is a **proposed target**, not a result. The result tables in §5.2 and §6 are deliberately empty until someone measures them.

---

## 1. What can and cannot be automated

| Layer | Automatable in CI | Notes |
| --- | --- | --- |
| Pure helpers (candidate extraction, confidence bands, crop maths) | Yes | jsdom/vitest, no wasm, no camera |
| Scanner component states (idle, permission denied, OCR failure, timeout, low confidence) | Yes | Stub the OCR engine and `getUserMedia`; never load the real 2.7 MiB wasm in CI |
| Wire contract of the lookup (`GET /customers?search=`) | Yes | Existing pattern: real `api()` against a stubbed `fetch` (`customers-api-contract.test.tsx`) |
| Wizard integration (scan → select vehicle → steps 3–6 unchanged) | Yes | Extend `new-wash.test.tsx` |
| Capture UI against a synthetic video | Partly | Chromium `--use-fake-device-for-media-stream` + `--use-file-for-fake-video-capture=<file>.y4m` **[A: to be proven in Phase 3]** — proves the video→canvas→crop path runs, proves nothing about accuracy |
| Real OCR accuracy | **No** | Needs a device and an authorised dataset |
| Safari/iOS runtime behaviour | **No** | WebKit on Linux CI ≠ iOS Safari; wasm and memory behaviour differ |
| CSP enforcement | Partly | Header assertions in a build check; real violations only in a browser |

**Consequence:** CI proves "the plumbing works and nothing regressed". It does not prove "the plate is read".

---

## 2. Unit tests (must exist before the component)

| Test | Asserts |
| --- | --- |
| `toCandidates` strips noise | `"KA-01 AB 1234"` → display `KA 01 AB 1234`, search `KA01AB1234` |
| `toCandidates` rejects junk | `""`, `"--"`, `"AB"` (below the 3-char `normalizeRegistration` floor), `"1234567890123456789"` |
| Ordering | higher word confidence first; ties keep reading order |
| Cap | never more than 5 candidates |
| Bands | 75/74/45/44 map to `prefill`, `warn`, `empty` exactly as `mobile-anpr-architecture.md` §8 |
| Crop maths | pad is applied inside the frame bounds; a 1×1 crop does not produce a 0-width canvas |
| Upscale | output height ≥ 96 px and ≤ device limit for any input aspect |

The pipeline's only "business logic" lives here. If these pass, a wrong plate is a model problem, not a code problem.

---

## 3. Component tests (stubbed engine)

Every one of these is a state the employee can actually hit:

| # | Scenario | Expected |
| --- | --- | --- |
| 1 | Camera permission denied | message names the permission; manual entry still usable; no unhandled rejection |
| 2 | No camera / no `mediaDevices` | manual-entry-only state, no crash |
| 3 | Camera starts, frame captured, crop confirmed | canvas produced, OCR called exactly once |
| 4 | OCR returns high confidence | input pre-filled, focused, editable, warning absent |
| 5 | OCR returns low confidence | input empty, warning shown, no lookup attempted |
| 6 | OCR throws | error state, "Try again" + manual entry; no toast spam |
| 7 | OCR exceeds 12 s | timeout state, worker disposed |
| 8 | Dialog closed mid-scan | worker terminated, tracks stopped, no state update on unmounted component |
| 9 | 1 customer, matching vehicle | vehicle selected; wizard still on Step 2 |
| 10 | Plate belongs to another customer | "belongs to <name>" + switch action returns to Step 1 |
| 11 | No match | `NewVehicleDialog` open and pre-filled with the plate |
| 12 | Duplicate-plate 409 from `POST /vehicles` | existing API error surfaced as-is; dialog stays open |
| 13 | Lookup network failure | toast, dialog stays open, manual selection unaffected |
| 14 | Employee edits the plate before confirming | lookup uses the edited value, not the OCR value |
| 15 | Rapid double-tap on "Use plate" | exactly one lookup |
| 16 | Stream cleanup | `track.stop()` called once per track on unmount |

Also required, because it is an invariant rather than a feature:

- **No upload:** assert `fetch` is never called with an image body during the entire scan flow.
- **No persistence:** assert `localStorage`/`sessionStorage` writes do not contain the plate.

---

## 4. Device matrix

Owner-run; the agent cannot perform any of it.

| Tier | Device example | OS / browser | Why it is in the matrix |
| --- | --- | --- | --- |
| Android low | 3 GB RAM, ~2021 budget | Android 12+, Chrome stable | The realistic worst case: memory pressure, slow single-thread wasm |
| Android mid | 6 GB, 2022 | Android 14+, Chrome stable | The likely shop floor device |
| Android high | 8 GB+, 2024 | Android 15+, Chrome stable | Upper bound, WebGPU-capable (still unused in MVP) |
| iPhone small | SE / 13 mini | iOS 17 or 18, Safari | Smallest memory ceiling still in service |
| iPhone current | 13/14/15 | current iOS, Safari | Main Apple path |
| iPhone latest | 16/17 | iOS 26, Safari | WebGPU/WebAssembly feature drift |
| iOS Chrome | any | Chrome on iOS (= WebKit) | Proves we do not depend on Chromium behaviours |

Per device, record: browser version, camera permission state, time-to-first-recognition (cold and warm), per-scan time, page memory before/after 10 scans, any crash, any CSP violation, and whether the tab survives being backgrounded mid-scan.

### Capture conditions (each one, on one Android and one iPhone)

1. Bright direct sunlight (glare on the plate)
2. Overcast daylight
3. Night with headlights behind the camera
4. Plate angled ≥ 30° (perspective)
5. Dirt / partial occlusion
6. Motion (engine idling, hand shake)
7. HSRP (high-security registration plate, white-on-white-ish)
8. Older black-on-yellow commercial plate
9. Two plates in frame (the crop must be the only thing that decides)
10. Deviating fonts / non-standard spacing

---

## 5. Accuracy measurement protocol

### 5.1 Method

- **Dataset:** supplied by the owner. Minimum 100 images per condition in §4, ground truth transcribed by hand, splits held out (no image used to tune anything).
- **Per image:** one manual crop by the tester, one scan, no retries. Retries are counted separately.
- **Metrics:**
  - `exact` — normalised output equals ground truth (`normalizeRegistration().search`)
  - `char err` — Levenshtein distance ÷ ground-truth length, averaged
  - `usable` — output would resolve to the correct vehicle after employee correction; this is the number that matters commercially
  - `recovery` — exact match with the crop retried once
- **Reported per condition and per device tier**, never as one blended number.

### 5.2 Results (empty — nothing measured)

| Condition | Images | Exact **[M]** | Char err **[M]** | Usable **[M]** | Notes |
| --- | --- | --- | --- | --- | --- |
| Daylight, straight | — | — | — | — | — |
| Glare | — | — | — | — | — |
| Night | — | — | — | — | — |
| Angled | — | — | — | — | — |
| Dirty | — | — | — | — | — |
| HSRP | — | — | — | — | — |
| Black/yellow | — | — | — | — | — |

### 5.3 Proposed bars (proposals, not commitments)

| Metric | Proposed bar | Consequence if missed |
| --- | --- | --- |
| Exact match, daylight straight | ≥ 85% | Ship as assistive only, or move to G2 (PP-OCR) |
| Exact match, all conditions pooled | ≥ 65% | As above |
| Usable after one correction | ≥ 95% | Below this the feature is slower than typing; reconsider |
| Crash-free sessions | 100% | Blocks release outright |

If the daylight bar is missed, the honest outcome is **"ship the scan button, keep the copy that says it is a shortcut"**, not a quieter threshold.

---

## 6. Performance measurements (to fill in)

| Measurement | Method | Proposed target | Result |
| --- | --- | --- | --- |
| First-scan download | Network panel, cold cache: `worker-v7.min.js` + core wasm + `eng.traineddata.gz` | ≤ 6 MiB **[V: 5.7 MiB on disk]** | **[M]** |
| Cold first recognition (mid Android, 4G) | stopwatch: tap scan → candidates | ≤ 6 s | **[M]** |
| Warm recognition | stopwatch, worker alive | ≤ 2.5 s on mid Android, ≤ 2 s on iPhone | **[M]** |
| Frame capture + preprocess | `performance.now()` around the synchronous stage (dev only, not logged in production) | ≤ 100 ms | **[M]** |
| Memory after 10 scans | DevTools / Safari memory, then force GC | no monotonic growth; no reload | **[M]** |
| Battery/thermal | 20 scans, device temperature note | no throttling collapse | **[M]** |
| iOS tab survival | background the tab for 2 min mid-scan, return | dialog recovers to the frozen frame; no partial result | **[M]** |

---

## 7. Security and CSP tests

| Test | Expected |
| --- | --- |
| Header assertion (build/`_headers` check) | `script-src` is exactly `'self' 'wasm-unsafe-eval'`; `object-src 'none'` still present; no `'unsafe-eval'`, no `'unsafe-inline'`, no `*` |
| No `worker-src blob:` regression | header contains no `blob:` in `worker-src`/`script-src` |
| Positive: scan works with the token | one scan on each platform, zero CSP violation console entries |
| Negative: scan fails without the token | remove the token on a preview build → wasm compilation blocked, error caught, manual entry offered (proves the test is meaningful) |
| Worker origin | `new Worker` URL is same-origin; DevTools shows no third-party request during a scan |
| No upload | Network panel during a full scan: only `GET /api/v1/customers?search=…` (after confirm) |
| Asset caching | `curl -I /anpr/…` → `cache-control: public, max-age=31536000, immutable`; second load not re-downloaded |
| Asset MIME | `.wasm` served as `application/wasm`; `.gz` as `application/gzip` (or served decompressed consistently) |
| XSS impact unchanged | a string-eval probe (`eval("1")`) is still blocked by CSP |

---

## 8. Regression tests

| Area | Assertion |
| --- | --- |
| Existing wizard | `new-wash.test.tsx` — all six steps, validation, draft save/restore still pass untouched |
| Wash-job evidence | Step 4 still blocks Continue without photo + location; an ANPR scan does not satisfy it |
| Payload shape | `createJobSchema` still rejects benefit fields and unknown keys |
| Existing endpoints | No status code, field or permission change in `customers`/`vehicles` suites |
| Staff masking | A STAFF user still receives masked phone numbers; the scan adds no new phone surface |
| Bundle | web build size delta ≤ ~30 KiB gzipped for app code (models are separate files, not in the JS bundle) |

Full battery before any release: `pnpm -r typecheck`, `pnpm -r test`, `pnpm run build:web`, `pnpm --filter @washpro/api exec wrangler deploy --dry-run`, `git diff --check`.

---

## 9. Accessibility

- The scanner is a normal `Dialog`: focus trapped, Escape closes, focus returns to the trigger.
- Live region announces state changes: "Camera ready", "Reading plate…", "Read: KA 01 AB 1234 — check it", "Couldn't read the plate".
- The crop box is operable without a pointer: arrow keys move it, `Shift`+arrow resizes, or a "skip crop" path straight to OCR + typing.
- The confirm input has a visible label and `inputMode="text"`, `autoCapitalize="characters"`, `autoCorrect="off"`, `spellCheck={false}`.
- Contrast: confidence warnings meet 4.5:1; the state is never conveyed by colour alone.
- A screen-reader user can complete the flow without the camera at all (manual entry path is first-class).

---

## 10. Exit criteria per phase

| Phase | Definition of done |
| --- | --- |
| 2 (implementation) | unit + component + regression suites green; no upload/telemetry; CSP diff reviewed; build and dry-run clean |
| 3 (device POC) | §4 matrix run on at least one Android and one iPhone; §6 filled; §7 positive + negative proven on both |
| 4 (accuracy) | §5.2 filled from the owner's dataset; G1 decision recorded in `docs/DECISIONS.md` |
| 5 (release) | §5.3 bars met or the feature is explicitly labelled assistive; docs updated; owner's manual sign-off |

No phase may declare done on the basis of "it compiled".
