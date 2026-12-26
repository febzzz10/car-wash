# Mobile ANPR — Implementation Plan

_Date: 2026-12-06 · Phase 1, plan only. Nothing here is implemented. Each step is a separate, revertable commit; no step depends on a later one._

Legend: **[V]** = verified in this repo today · **[A]** = estimate.

---

## 0. Preconditions (Phase 2 approval)

1. Approve the CSP token `'wasm-unsafe-eval'` and the `/anpr/*` cache rule.
2. Approve `tesseract.js@7.0.0` + `@tesseract.js-data/eng@1.0.0` as the only new packages.
3. Approve Step 2 ("Vehicle") as the entry point.
4. Approve manual crop only (no detector).
5. Accept that accuracy stays unmeasured until the owner supplies the dataset and devices.

**Not changing:** `apps/api/**` (no route, no schema, no migration), `apps/api/wrangler.jsonc`, `apps/web/wrangler.jsonc`, `apps/web/src/worker.ts`, `packages/contracts/**`, `packages/domain/**`.

---

## 1. Step-by-step

### Step 1 — Assets, cache rule, CSP token

**Files**

| File | Change |
| --- | --- |
| `apps/web/package.json` | add `tesseract.js@7.0.0` (dependencies), `@tesseract.js-data/eng@1.0.0` (devDependencies); `build`/`dev` scripts run `node scripts/copy-anpr-assets.mjs` first |
| `apps/web/scripts/copy-anpr-assets.mjs` *(new, ~30 lines)* | copy `worker.min.js`, `tesseract-core-simd-lstm.*`, and `4.0.0_best_int/eng.traineddata.gz` from `node_modules` into `apps/web/public/anpr/`; fail loudly if a source file is missing; idempotent. The exact core filenames `tesseract.js` resolves for `corePath` must be confirmed on the first real run (assert them in the script, not in a comment) |
| `apps/web/public/_headers` | `script-src 'self' 'wasm-unsafe-eval'`; new `/anpr/*` block with `Cache-Control: public, max-age=31536000, immutable` |
| `.gitignore` | ignore the generated `apps/web/public/anpr/` directory |

**Why a copy script and not a bundler import:** the wasm and language data must sit at stable, same-origin paths that the worker can resolve at runtime; hashed `/assets/*` names would need runtime plumbing for no benefit. Two `_headers` lines beat a Vite plugin.

**Verification**

```bash
pnpm install
pnpm --filter @washpro/web build
ls apps/web/dist/anpr            # worker, core, lang present
pnpm -r typecheck && pnpm -r test
git diff --check
```

Then, in a browser on the built preview: no CSP violation on any existing page, and a one-line probe confirms wasm compiles (`WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0]))` resolves). Remove the token, rebuild, confirm the probe is blocked — that negative result is the proof the token is required.

**Exit criteria:** app behaves identically with no scanner; asset headers immutable; revert = one line.

---

### Step 2 — Pure helpers + unit tests

**Files**

| File | Change |
| --- | --- |
| `apps/web/src/lib/plate-normalise.ts` *(new, ~60 lines)* | `toCandidates(raw): PlateCandidate[]`, `confidenceBand(n)`, `sanitiseOcrText(s)`; uses `normalizeRegistration` from `@washpro/domain` |
| `apps/web/src/lib/plate-preprocess.ts` *(new, ~50 lines)* | `cropToCanvas(source, box, pad)`, `toOcrGrey(canvas)`; no DOM beyond canvas |
| `apps/web/src/lib/plate-normalise.test.ts`, `plate-preprocess.test.ts` *(new)* | the cases in `mobile-anpr-testing.md` §2 |

No UI, no camera. Ships and reverts invisibly.

**Exit criteria:** unit tests green; `normalizeRegistration` remains the only normaliser (no duplicate logic).

---

### Step 3 — OCR engine module

**Files**

| File | Change |
| --- | --- |
| `apps/web/src/lib/plate-ocr.ts` *(new, ~120 lines)* | `type OcrEngine = (canvas) => Promise<RawOcr>`; `tesseractEngine` implemented with a **lazy `await import("tesseract.js")`** so the package is a separate chunk, loaded only when a scan starts; one worker per call-site, terminated in `finally`; 12 s `Promise.race`; all paths same-origin |
| `apps/web/src/lib/plate-ocr.test.ts` *(new)* | non-OCR contract only (timeout path, dispose called, error propagation) using a stub, not the real wasm |

**Why lazy import:** keeps ~0.1 MiB and the whole dependency graph out of the initial bundle for every user who never scans.

**Why an injected `OcrEngine` instead of `vi.mock`:** the scanner takes `engine?: OcrEngine` (default `tesseractEngine`); tests pass a stub. No module-mocking machinery, no wasm in CI, same as the repo's existing injectable-deps precedent on the API side.

**Exit criteria:** typecheck with `verbatimModuleSyntax`/`exactOptionalPropertyTypes` clean; no top-level import of `tesseract.js` anywhere else.

---

### Step 4 — Scanner dialog

**Files**

| File | Change |
| --- | --- |
| `apps/web/src/components/plate-scanner.tsx` *(new, ~320 lines)* | `Dialog` (existing component) with states: idle → camera → frozen frame → crop → reading → result → confirm; file-upload fallback; manual-entry escape; error/toast handling via `useToast`; `aria-live` status; cleanup on unmount |
| `apps/web/src/components/plate-scanner.test.tsx` *(new)* | the 16 scenarios in `mobile-anpr-testing.md` §3 |

**Reuse, do not reinvent:** `Dialog`, `Button`, `EmptyState`, `ErrorState` from `components/ui.tsx`; the camera permission/stream pattern from `PhotoLocationStep` (`new-wash.tsx:736-915`); `useToast`. No new CSS framework, no new state library, no `window.*` dialog.

**Exit criteria:** all component tests green; the component does not import the API client (lookup happens in the page); zero `fetch` calls during a scan (asserted in test 16).

---

### Step 5 — Wizard integration

**Files**

| File | Change |
| --- | --- |
| `apps/web/src/pages/new-wash.tsx` | "Scan number plate" button in Step 2; on confirm, one `GET /customers?search=<display>` via `api<CustomerListPayload>`; resolve to existing vehicle, switch-customer prompt, or pre-filled `NewVehicleDialog`; hide the button without `customers.read` |
| `apps/web/src/pages/new-wash.test.tsx` | 6 new tests: resolve, switch, no-match, duplicate 409, permission hidden, Step 4 evidence still mandatory |

**No new endpoint.** `GET /customers?search=` already normalises with `normalizeRegistration` and returns `matching_registrations` **[V: `customers.ts:91-113, 166-186`]**. If measurement later shows it is insufficient, that is a separate, reviewed API change — not part of this plan.

**Exit criteria:** full web suite green; existing wizard tests untouched and passing; no draft/serialiser change.

---

### Step 6 — Docs and state

| File | Change |
| --- | --- |
| `docs/SECURITY.md` | the CSP token, why it exists, and the negative test |
| `docs/PROJECT_STATE.md` | one concise entry (what shipped, what was measured) |
| `docs/DECISIONS.md` | only if a decision is made that a future reader would otherwise re-litigate (e.g. "no detector in MVP") |
| `docs/ARCHITECTURE.md` | one line in the frontend section: on-device OCR, no upload |

---

## 2. Dependency justification

| Package | Version | Licence | Why unavoidable | Alternative considered |
| --- | --- | --- | --- | --- |
| `tesseract.js` | 7.0.0 exact | Apache-2.0 **[V]** | Only licence-clean, browser-sized OCR that needs no model conversion or custom decoder | `onnxruntime-web` + PP-OCR (4× download + ~150 lines of CTC decode) — deferred to G2 |
| `@tesseract.js-data/eng` | 1.0.0 exact (dev) | MIT packaging, Apache-2.0 data **[V]** | Supplies the 2.82 MiB language file from pinned, offline npm content | Committing a 2.8 MiB binary to git, or downloading data at build time (network in CI) — both worse |

Both pinned exactly (no `^`): these are binary distributions where a minor bump has previously changed CSP/worker behaviour, and the copy script depends on exact file paths.

**Not added:** OpenCV.js, onnxruntime-web, any Ultralytics output, any PWA plugin, any analytics.

---

## 3. Verification per step (AGENTS.md workflow)

After every step:

```bash
git diff --check && git diff --stat && git status --short
pnpm install --frozen-lockfile
pnpm --filter @washpro/web typecheck
pnpm --filter @washpro/web test
pnpm -r typecheck
pnpm -r test
pnpm run build:web
pnpm --filter @washpro/api exec wrangler deploy --dry-run    # even though API is untouched
```

Report pre-existing failures separately. The recorded baseline is 1103+ tests with a known set of 6 pre-existing Playwright failures (`docs/PROJECT_STATE.md` items 26–28); do not conflate them with new failures.

---

## 4. Commit sequence

```
feat(web): add on-device ANPR assets, cache rule and wasm CSP token
feat(web): add plate normalisation and preprocess helpers
feat(web): add tesseract OCR engine wrapper with timeout and dispose
feat(web): add plate scanner dialog with crop and manual fallback
feat(web): wire plate scan into new-wash vehicle step
docs: record ANPR security, state and decisions
```

One concern per commit; no commit touches the API.

---

## 5. Risk register

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| Accuracy is poor on real Indian plates | Medium | Confirm step, manual entry, G1/G2 gates, honest copy ("shortcut, check it") |
| iOS Safari kills the tab under memory pressure | Medium | 1280 px frames, clamp canvases to zero width on close, single worker, terminate after each scan |
| Worker fails to bootstrap on some device | Low | 12 s timeout, explicit error state, manual entry; tested on 7 devices in Phase 3 |
| `@tesseract.js-data/eng` file layout changes in a patch | Low | exact version pin + copy script fails loudly at build |
| CSP token rejected by policy review | Low | it is the narrowest possible grant; the alternative (`'unsafe-eval'`) is worse, and no-wasm means no feature |
| Someone later adds a CDN path | Low | the model evaluation and security docs both state same-origin-only |
| Employees treat the plate as authoritative | Medium | mandatory confirm, no auto-submit, no default-accept |

---

## 6. Explicitly out of scope

Detector, auto-crop, multi-frame voting, batch scanning, OCR of documents/receipts, plate-grammar validation, scan history, audit entries, analytics, PWA install, offline queue, R2 storage, new endpoints, migrations, new Cloudflare resources, WebGPU, multi-threaded wasm, COEP.

---

## 7. Stop point

This plan ends at Phase 2 approval. Phases 3–5 (device POC, accuracy measurement, release) need the owner's hardware and dataset; the agent cannot produce their evidence.
