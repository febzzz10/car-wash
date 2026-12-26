# Mobile ANPR — Phase 0 Repository Audit

_Date: 2026-12-06 · Audit only. No application code, schema, config or dependency was changed._
_Cloudflare limits quoted below were read from official docs on 2026-12-06 (see §11)._

Legend: **[V]** = verified by reading the code/config in this repo · **[A]** = assumption or estimate, not verified.

> **Corrections made in Phase 1 (2026-12-06)** — see `mobile-anpr-cloudflare-cost.md` §1 and `mobile-anpr-architecture.md` §10:
> (a) Worker **static-asset requests are free and unlimited**, so serving model files as assets costs zero requests and zero storage — the §11 caveat is withdrawn;
> (b) `apps/web/public/_headers` sets `Cache-Control: no-store` on `/*`, so anything under `public/` (e.g. `/models/*`) is re-downloaded on every page load unless an explicit immutable rule is added. Only `/assets/*` is immutable today.

---

## 1. Existing architecture overview

**[V]** Cloudflare-only, two Workers, one D1, two R2 buckets, one KV namespace, one Durable Object.

```
Browser (React SPA)
  │
  ▼
washpro-web        Worker, public (workers_dev: true, preview_urls: false)
  │  main: src/worker.ts
  │  assets: ASSETS → dist/ , not_found_handling: single-page-application
  │  services: API → car-wash
  │
  ├── /api/*     → env.API.fetch(new Request(request.url, request))
  ├── /invoice/* → env.API.fetch(...)          (kept for smoke checks only)
  └── /*         → env.ASSETS.fetch(request)
        │
        ▼
car-wash           Worker, private (workers_dev: false), Hono 4
  DB (D1 washpro-dev) · CACHE (KV) · UPLOADS (R2) · INVOICES (R2)
  NOMINATIM_THROTTLE (Durable Object, class NominatimThrottle)
  cron: 17 2 * * *
```

- **[V]** Frontend has **no PWA configuration**: `apps/web/index.html` contains only viewport/theme-color/description; there is no `manifest.webmanifest`, no service worker, no `vite-plugin-pwa`. "Installed PWA" would be new work, not an existing capability.
- **[V]** Frontend is a single SPA with `createBrowserRouter` (`apps/web/src/App.tsx:101`). No per-route code splitting beyond what Vite produces.
- **[V]** Tenant context comes from the session on the server; the frontend never sends an organization ID. There is no tenant switcher in the client (single-org deployment).
- **[V]** Monorepo: `apps/web`, `apps/api`, `packages/contracts` (Zod schemas + enums), `packages/domain` (pure business logic).

## 2. Relevant file paths

| Area | Path |
| --- | --- |
| New wash wizard (6 steps) | `apps/web/src/pages/new-wash.tsx` |
| Existing camera capture | `apps/web/src/pages/new-wash.tsx:736-915` (`PhotoLocationStep`) |
| Wizard draft persistence | `apps/web/src/lib/wizard-draft.ts` |
| API client / CSRF | `apps/web/src/lib/api.ts` |
| Data hook | `apps/web/src/hooks/use-api-data.ts` |
| UI kit (Button/Card/Dialog/EmptyState/ErrorState/StatusBadge) | `apps/web/src/components/ui.tsx` |
| Toasts | `apps/web/src/components/toast.tsx` |
| Autocomplete precedent (ARIA combobox) | `apps/web/src/components/vehicle-attribute-autocomplete.tsx` |
| CSP + security headers (assets) | `apps/web/public/_headers` |
| Web Worker router | `apps/web/src/worker.ts`, `apps/web/wrangler.jsonc` |
| API app + global middleware | `apps/api/src/app.ts` |
| Vehicles routes | `apps/api/src/routes/vehicles.ts` |
| Customers routes (registration search) | `apps/api/src/routes/customers.ts` |
| Wash-job creation | `apps/api/src/routes/wash-jobs.ts` |
| Uploads (photo challenge + R2) | `apps/api/src/routes/uploads.ts` |
| Rate limit (KV) | `apps/api/src/services/rate-limit.ts` |
| Audit logging | `apps/api/src/services/audit.ts` |
| Phone masking | `apps/api/src/services/phone-masking.ts` |
| Registration normalisation | `packages/domain/src/normalization.ts:16` |
| Permissions + error codes | `packages/contracts/src/enums.ts` |
| Vehicle/customer Zod input | `packages/contracts/src/schemas.ts:69` |
| API Worker config (bindings/secrets) | `apps/api/wrangler.jsonc` |

## 3. Existing vehicle / customer / service-order data model

**[V]** From `apps/api/migrations/0002_customers_and_vehicles.sql`, `0003_services_and_wash_jobs.sql`, `0008_reporting_indexes_and_views.sql`:

- `customers` — org-scoped, `UNIQUE (organization_id, phone_normalized)`, `status ACTIVE|INACTIVE`, snapshots/counters.
- `vehicles` — org-scoped, `customer_id` FK (one customer → many vehicles), `registration_number` (display) + `registration_normalized` (search form), `UNIQUE (organization_id, registration_normalized)`.
- Registration uniqueness: **per organization**, enforced by the DB unique constraint. Duplicate vehicles are impossible for the same org+plate.
- Vehicles are **not** shared/transferred between customers — there is no join table; `customer_id` is `NOT NULL`.
- `wash_jobs` — `vehicle_id` FK + immutable snapshots `vehicle_registration_snapshot`, `customer_*_snapshot`, `status`, `payment_status`, money columns, optimistic `version`.
- `vehicle_photos` — per job, `photo_type`, joined to vehicles; photos are stored as `file_assets` rows pointing at R2.
- Indexes that already make plate lookup cheap: `ix_vehicles_registration (organization_id, registration_normalized)` plus the unique index on the same columns.

**[V]** Registration normalisation (`packages/domain/src/normalization.ts`):
`display` = trim → uppercase → non-alphanumerics to single spaces; `search` = display with spaces removed; rejects `< 3` chars. So `ka-01 ab 1234` → display `KA 01 AB 1234`, search `KA01AB1234`. This is **format-agnostic** — it does not validate Indian plate grammar, which is correct for ANPR (OCR output is normalised, not policed) but means a garbage OCR string can pass if ≥3 chars.

## 4. Existing API endpoints relevant to ANPR

All under `/api/v1`, all behind `requireSession` (cookie `__Host-washpro_session`, CSRF header on writes).

| Endpoint | Permission | Relevance |
| --- | --- | --- |
| `GET /customers?search=` | `customers.read` | **[V]** Already matches customer **name, phone AND vehicle registration exactly** (`customers.ts:94,111`), returning `matching_registrations`. This is a ready-made "who owns this plate?" lookup. |
| `GET /vehicles?search=&limit=&cursor=` | `vehicles.read` | **[V]** Substring (`LIKE %X%`) on `registration_normalized`, cursor-paginated, returns `vehicle_type_code`, `customer_name`, `customer_phone` (masked for staff). |
| `GET /vehicles/:id` | `vehicles.read` | Detail + history. |
| `POST /vehicles` | `vehicles.create` | **[V]** Normalises via `normalizeRegistration`, rejects duplicates via UNIQUE, upserts make/model dictionaries. |
| `PATCH /vehicles/:id` | `vehicles.update` | Version-guarded update. |
| `POST /wash-jobs` | `wash_jobs.create` | **[V]** Requires `vehicleId`, `customerId`, services, and **mandatory live photo + reverse-geocoded location**; rejects benefit fields. |
| `POST /uploads/photo-challenge` | `wash_jobs.create` | **[V]** KV nonce with `sessionId` binding + expiry; the photo upload must carry a fresh nonce. |
| `POST /uploads/photo` | `wash_jobs.create` | **[V]** Size/type/magic-byte checks, R2 `UPLOADS`, creates `file_assets`. |
| `POST /geocode/reverse` | `wash_jobs.create` | KV-cached reverse geocoding (LocationIQ → throttled Nominatim DO). |

**Conclusion:** the "scan → plate → find vehicle → continue wash" path can be built on existing endpoints. A dedicated lookup endpoint is *optional*, not required (see §9).

## 5. Tenant isolation implementation

**[V]** Established at three layers:

1. Session middleware puts `auth.organizationId` / `auth.branchId` / `auth.role` / `auth.permissions` on the context (`apps/api/src/middleware/auth.ts` via `requireSession`).
2. Every query in the routes above filters on `auth.organizationId` (vehicles list line 65; customers search; wash-job create resolves the vehicle with `organization_id = ?`).
3. Client-supplied IDs are re-verified (e.g. `POST /vehicles` checks the customer belongs to the caller's org and is `ACTIVE`).

There is no client-supplied tenant parameter anywhere. **[V]** Staff phone numbers are masked in list/detail responses by `maskCustomerPhoneRow` / `maskPhoneSnapshotRow`.

## 6. Current Cloudflare infrastructure

**[V]** From both `wrangler.jsonc` files:

| Worker | Binding | Type | Target |
| --- | --- | --- | --- |
| washpro-web | `ASSETS` | Assets | `dist/` (SPA fallback) |
| washpro-web | `API` | Service | `car-wash` |
| car-wash | `DB` | D1 | `washpro-dev` (`f12e4f56-…`) |
| car-wash | `CACHE` | KV | `72cd173f…` |
| car-wash | `UPLOADS` | R2 | `washpro-uploads-dev` |
| car-wash | `INVOICES` | R2 | `washpro-invoices-dev` |
| car-wash | `NOMINATIM_THROTTLE` | Durable Object | `NominatimThrottle` |

Deployed today (last recorded): `washpro-web` `5eaf29d0…`, `car-wash` `4f548930…` at commit `a267eff`; the working tree has moved on since (`fb84948`). Local vs deployed difference is tracked in `docs/PROJECT_STATE.md`.

**[V]** Security headers affecting ANPR, from `apps/web/public/_headers`:

```
Content-Security-Policy: default-src 'self'; ... script-src 'self'; style-src 'self'; ...
  img-src 'self' blob: data:; media-src 'self' blob:; ... upgrade-insecure-requests
Permissions-Policy: camera=(self), geolocation=(self), microphone=()
Cross-Origin-Opener-Policy: same-origin      (no Cross-Origin-Embedder-Policy)
```

Consequences (all **[V]** from the header text, consequences **[A]** until measured in a browser):

- `script-src 'self'` has **no `'wasm-unsafe-eval'`** → WebAssembly compilation is blocked by CSP. This must change for any WASM inference.
- No `worker-src` directive → falls back to `default-src 'self'` → **blob-URL Workers are blocked**, which breaks the default Tesseract.js worker bootstrap unless a directive is added.
- No `Cross-Origin-Embedder-Policy` → **no `SharedArrayBuffer`** → OCR/WASM threads unavailable; single-threaded only. Adding COEP is possible (all current assets are same-origin) but is a global header change affecting every asset and any future third-party asset.
- `img-src ... blob: data:` already allows canvas/blob previews for the ANPR crop. Good.
- `camera=(self)` already permits `getUserMedia`. Camera already works in production for the wash photo step **[V]**.

## 7. Existing testing strategy

**[V]** Commands (root `package.json`): `pnpm -r typecheck`, `pnpm -r test`, `pnpm run build:web`, `pnpm --filter @washpro/api exec wrangler deploy --dry-run`, `pnpm run test:e2e` (Playwright), `node --test` for deployment + migration tooling.

- API integration tests: `apps/api/test/*.test.ts` (40 files) on `@cloudflare/vitest-pool-workers` with a real local D1 and seeded fixtures; vitest config sets dummy secrets and `APP_ENV=test`.
- Web tests: jsdom + Testing Library, ~40 files including `new-wash.test.tsx` (73 KB — the largest suite) and per-endpoint wire-contract tests that run the real `api()` against a stubbed `fetch`.
- Domain/contracts: pure unit tests.
- E2E: one spec, `e2e/washpro.spec.ts`, with a mocked API.
- Last recorded full run: **1103 tests passing** (`docs/PROJECT_STATE.md`).

No test harness exists for: real device/browser matrix, camera hardware, WASM, or recognition accuracy.

## 8. Possible integration points

Ranked by how little new code each needs.

1. **Wizard entry point — Step 1 "Select a vehicle"** (`new-wash.tsx:403`). Today it lists the chosen customer's vehicles with an "Add vehicle" dialog. A "Scan number plate" button here that resolves to an existing vehicle (or to a customer, then their vehicle) is the smallest insertion.
2. **Customer search (Step 0)** — **[V]** `GET /customers?search=` already matches registration exactly. Feeding an OCR result into the existing search box is a zero-backend change and reuses the existing result UI (which already shows `matching_registrations`).
3. **Existing camera code** — reuse the `getUserMedia({ facingMode: 'environment' })` + canvas → blob pattern from `PhotoLocationStep`. Do **not** reuse its upload path: the wash job's mandatory live photo is a separate, challenge-nonce-bound artefact and must stay that way.
4. **Vehicle creation** — reuse `NewVehicleDialog` (`new-wash.tsx:1317`) and `POST /vehicles`; no new create path.
5. **Optional extras (not proposed for MVP)** — `/uploads/photo` for keeping scan images, `auditStatement` for scan events, `checkRateLimit` for lookup throttling.

## 9. Risks and limitations

**Blocking/technical**

1. **CSP must be widened** (`'wasm-unsafe-eval'`, and `worker-src 'self' blob:` if a worker-based OCR runtime is used). This is a deliberate security-header change and needs explicit approval; it slightly weakens the script-src policy for the whole SPA.
2. **No PWA exists.** "Installed PWA" support means adding a manifest + service worker. Recommendation: **out of MVP scope** unless you want it; the feature must work in a plain browser (Chrome Android, Safari iOS) first. A service worker is *not* needed for model caching — Vite emits hashed files under `/assets/*` with `Cache-Control: public, max-age=31536000, immutable` **[V]**.
3. **Device testing cannot be done by me.** I have no Android/iPhone hardware. Phase 6 "Android + iPhone testing" will need you to run a checklist on your devices; I can only provide the checklist and automated coverage.
4. **Recognition accuracy is unknown and unmeasurable today.** No Indian plate image set exists in the repo. Accuracy claims require an authorised dataset of real plates, which only you can supply.
5. **iOS Safari memory ceiling** for WASM + canvas on older iPhones is a real risk; the pipeline must free tensors/canvases and degrade to manual entry.
6. **The wash job already requires a live photo + location at Step 3.** An ANPR capture at Step 1 is a *different* capture and must not satisfy or bypass the mandatory evidence step.
7. **Two-stage pipeline is the hard part.** OCR alone is not ANPR; a plate detector plus OCR plus a fixed-layout crop is required. Small, commercially licensed plate detectors trained on Indian plates are scarce — most GitHub weights have unclear or non-commercial licences **[A]**. This is the main Phase 1 risk.

**Product/data**

8. OCR output is text, not truth: the employee must confirm and be able to edit before any lookup. (Already the stated requirement.)
9. Storing scan images/metadata is optional business value; defaulting to no upload keeps D1/R2 writes at zero and avoids a migration.
10. Staff need `customers.read` (and `vehicles.read`) for the lookup path — whether every wash operator account has them today must be checked per account **[A]**.

**Operational**

11. Cloudflare free allowances are **account-level** and shared with the rest of the account (existing Workers, D1, KV usage). Exceeding Workers' 100k requests/day returns `1027`; exceeding D1's daily rows returns query errors.
12. Model weights served as Vite assets count against the web Worker's static-asset limits (25 MiB per file, 20,000 files) and are re-uploaded on every deploy **[V]**.

## 10. Recommended implementation approach

1. **Client-side only inference.** No image leaves the device by default; no OCR in the Worker; no new Cloudflare resource.
2. **Model distribution via Vite static assets** (`apps/web/public/models/…` → `/assets/*` with immutable cache), not R2. This avoids a new binding/route, CORS, and any R2 operation cost. R2 stays an option only if models must ship without redeploying the web Worker.
3. **Reuse the existing lookup APIs first.** OCR result → `GET /customers?search=<normalized>` (exact registration match) → existing customer/vehicle selection UI. Add a dedicated read-only endpoint only if measurements show the customer-search path is insufficient.
4. **No database migration in the MVP.** No ANPR tables, no scan metadata, no image retention.
5. **Progressive enhancement.** Scan is a shortcut; the wizard's existing manual vehicle selection and `NewVehicleDialog` remain fully functional at all times. Camera failure → file upload → manual typing, in that order.
6. **Two-stage on-device pipeline**: crop/detect → normalise via the existing `normalizeRegistration` → employee confirms → lookup.

## 11. Estimated Cloudflare Free Plan usage

Verified 2026-12-06 from official docs:

| Service | Free allowance | Source |
| --- | --- | --- |
| Workers requests | 100,000/day (error 1027 beyond) | developers.cloudflare.com/workers/platform/limits |
| Workers CPU | 10 ms/request | same |
| Static assets | 20,000 files/version, 25 MiB per file | same |
| D1 rows read | 5,000,000/day | developers.cloudflare.com/d1/platform/pricing |
| D1 rows written | 100,000/day | same |
| D1 storage | 5 GB total | same |
| R2 storage | 10 GB-month/month | developers.cloudflare.com/r2/pricing |
| R2 Class A / Class B ops | 1M / 10M per month | same |
| KV | not re-verified in this phase | — |

Per-scan cost with the recommended design:

- Model download: **once per device** (HTTP cache, immutable) — 0 Worker invocations if served as an asset? No: assets are served by the `washpro-web` Worker, so each first-load counts as one Worker request per asset file. Subsequent loads are browser-cached but still traverse the Worker **[A]** — verify and consider `Cache-Control` + Cloudflare edge cache.
- Backend: **1–2 requests per scan** (customer search, then vehicles list) — D1 rows read per exact-registration lookup is a single index seek (`ix_vehicles_registration` / unique index), so well under ~30 rows read.
- D1 writes per scan: **0** (lookup only). Writes only if a new vehicle is created, via the existing endpoint.
- R2: **0 operations** (no image upload, models not in R2).

Realistic load: 10 shops × 150 washes/day × 2 requests = ~3,000 requests/day (3% of the free request allowance) and ~90,000 D1 rows read/day (1.8% of allowance). Comfortably free. Overage behaviour is documented in the cost doc in Phase 4.

## 12. Files likely to require modification

| File | Change |
| --- | --- |
| `apps/web/public/_headers` | CSP: add `'wasm-unsafe-eval'`; add `worker-src` if a worker runtime is used |
| `apps/web/src/pages/new-wash.tsx` | Entry point + scan state in Step 1; reuse `NewVehicleDialog` |
| `apps/web/src/components/plate-scanner.tsx` *(new)* | Camera/preprocess/detect/OCR/confirm component (single file, no new deps beyond the model runtime) |
| `apps/web/src/lib/plate-recognition.ts` *(new)* | Pure helpers: crop, normalise, confidence mapping (unit-testable) |
| `apps/web/public/models/*` *(new assets)* | Detector + OCR weights, versioned by filename |
| `apps/web/src/lib/wizard-draft.ts` | Only if scan state is persisted (recommended: don't persist) |
| `apps/web/package.json` | Model runtime dependency (e.g. `onnxruntime-web`, `tesseract.js`) — subject to Phase 1 licence/size review |
| `apps/api/src/routes/vehicles.ts` *(maybe)* | Only if a dedicated exact-plate lookup endpoint is proven necessary |
| `apps/web/src/pages/new-wash.test.tsx`, `apps/api/test/vehicles*.test.ts` | New tests |
| `docs/*` | The five ANPR docs |

Not touched: `apps/api/migrations/`, `apps/api/wrangler.jsonc`, `apps/web/wrangler.jsonc`, any Cloudflare resource, `worker.ts`, auth.

## 13. Expected migrations

**None for the MVP.** Reason: plates resolve against existing `vehicles.registration_normalized` (already uniquely indexed per org), and scan metadata is not required for the business flow. Any future "ANPR scan log" (model version, outcome, correction status) would be a small additive migration, deferred until there is a stated need.

## 14. Android and iPhone compatibility risks

| Risk | Platform | Notes |
| --- | --- | --- |
| CSP blocks WASM / Workers | both | **[V]** header today; fix is required and known |
| No `SharedArrayBuffer` (no COEP) | both | single-threaded OCR; slower on low-end Androids **[A]** |
| iOS Safari WASM memory ceiling | iPhone | must free buffers; fallback to manual entry **[A]** |
| WebGPU availability | iPhone (iOS 26+ Safari), some Android | feature-detect; **WASM is the baseline, WebGPU optional** **[A]** |
| Camera `facingMode: environment` | both | already used in production for the wash photo **[V]** |
| Camera in install PWA | both | untestable until a PWA exists |
| Model download over mobile data | both | size discipline matters; cache-first |
| Tab suspension / screen lock mid-scan | both | must recover without corrupt state |
| iCloud/OneDrive-synced repo paths | dev only | not a runtime concern |

Untested on both platforms at audit time — no device testing has been performed.

---

## Summary: what exists vs what must be built

**Exists and is reusable [V]:** camera capture pattern, plate normalisation, per-org unique registration storage + index, exact-registration customer search, vehicle list/detail/create, wash-job workflow, wizard UI kit, toast/error patterns, tenant isolation, test harness, immutable asset caching.

**Must be built:** on-device detector + OCR runtime and models, scan/confirm UI, CSP change, licence/model selection, accuracy dataset and measurement, device test run.

**Decision points for your approval before Phase 1:**

1. PWA install support — include or defer? (Recommend: defer; browser-only MVP.)
2. Model distribution — static Vite assets (recommend) or R2?
3. Plate-detection strategy — benchmark a small ONNX detector, or ship "manual crop + OCR" as the reliable baseline with detection as an enhancement? (Recommend: benchmark the detector, keep manual crop as the permanent fallback.)
4. Allow the CSP change (`'wasm-unsafe-eval'`, and `worker-src`)? Required for any WASM path.
5. Scan images: confirm **no upload / no retention** by default.
6. Who supplies the authorised Indian plate photo set for accuracy measurement, and on which devices will the Android/iPhone test run be performed?
