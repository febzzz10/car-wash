# WashPro Codebase Audit Report

_Generated: 2026-12-26_
_Scope: Full repository audit (`apps/api`, `apps/web`, `packages/contracts`, `packages/domain`, migrations)._
_Assumed load: One to a few car-wash branches, 2–15 concurrent staff/admin users, 20–100 washes per day, thousands of customers/vehicles/photos/invoices over a year._

> **Note:** Per request, **Finding #1 is intentionally NOT fixed** in this run. Findings **#2 through #20** have been fixed and verified.

---

## Summary Table

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | Must fix | Invoice email crashes on every real send with ₹ or emoji | **Skipped per user request** |
| 2 | Must fix | Static admin password can be bypassed via username or phone | Fixed & Verified |
| 3 | Must fix | Login errors leak raw internal error messages | Fixed & Verified |
| 4 | Must fix | Cancelling a wash job overwrites paid status and ignores concurrent edits | Fixed & Verified |
| 5 | Must fix | Retrying a payment with benefits returns the wrong JSON shape | Fixed & Verified |
| 6 | Must fix | Stacking a Wash Card with a referral reward over-deducts the customer's wallet | Fixed & Verified |
| 7 | Must fix | Reports and dashboard put early-morning revenue on the wrong day | Fixed & Verified |
| 8 | Must fix | New Wash hides returning customers' vehicles once the shop has over 50 cars | Fixed & Verified |
| 9 | Must fix | Customer reward balance goes negative after redeeming a reserved reward | Fixed & Verified |
| 10 | Must fix | Going Previous then Next breaks Page 3+ on all four paginated lists | Fixed & Verified |
| 11 | Must fix | Shared promise cache crashes concurrent reverse-geocode calls in Cloudflare Workers | Fixed & Verified |
| 12 | Must fix | Invoice replays and history endpoints leak unmasked customer phone numbers to staff | Fixed & Verified |
| 13 | Should fix | Wash detail timer drops paused time on resume and never auto-refreshes | Fixed & Verified |
| 14 | Should fix | Three screens read database columns that do not exist | Fixed & Verified |
| 15 | Should fix | Nightly photo cleanup stops deleting expired files once 500 photos exist | Fixed & Verified |
| 16 | Should fix | Concurrent job completion or reward edits corrupt cached stats and ledger rows | Fixed & Verified |
| 17 | Should fix | Benefit validation and payment recording are heavily duplicated and oversized | Fixed & Verified |
| 18 | Should fix | Duplicate routes, duplicate currency table, and leftover legacy list branches | Fixed & Verified |
| 19 | Nice to have | Zero-amount payment with partial benefits returns a misleading `STALE_VERSION` error | Fixed & Verified |
| 20 | Nice to have | Staff Payments page fires a 403 `/settings` call, and refund creation queries the wrong table | Fixed & Verified |

---

## Must Fix

### 1. Invoice email crashes on every real send with ₹ or emoji — **Skipped per user request**
- **Location:** `apps/api/src/services/gmail.ts:L103-108`, `apps/api/src/services/invoice-email.ts:L218-245`
- **What this is:** Sends the stored invoice PDF to the customer through the Gmail REST API.
- **Root cause & reproduction:** `buildInvoiceEmail` puts `₹` and emojis (`🚗✨`, `✅`, `😊`) in the plain-text email body. `sendInvoiceEmail` then passes the full MIME string to `base64Url(mime)`, which calls `btoa(value)`. `btoa` only accepts Latin-1 bytes and throws `InvalidCharacterError` for any character above `0xFF`. Because that DOMException is not an instance of `GmailError`, `invoice-email.ts` skips marking the idempotency row `FAILED`, leaving it stuck in `PROCESSING` forever and returning HTTP `502 EMAIL_SEND_FAILED`.
- **How to fix:**
  1. In `apps/api/src/services/gmail.ts`, replace `btoa(value)` inside `base64Url` with `bytesToBase64(new TextEncoder().encode(value))` (reusing the `bytesToBase64` helper already defined in the same file).
  2. Add a unit test calling `buildInvoiceMime` + `sendInvoiceEmail` with `buildInvoiceEmail` output containing `₹` and emojis.
- **Impact if skipped:** Every real INR or emoji invoice email fails and locks its idempotency retry key.
- **Status:** **Skipped (left unfixed per explicit user instruction).**

### 2. Static admin password can be bypassed via username or phone
- **Location:** `apps/api/src/routes/auth.ts:L395-407`, `apps/api/src/routes/auth.ts:L439-460`
- **What this is:** Production `hybrid_admin_staff` login, where the static admin authenticates with `ADMIN_LOGIN_PASSWORD` and staff authenticate against PBKDF2 hashes in D1.
- **Root cause & reproduction:** `handleHybridLogin` only checks whether the typed identifier equals `ADMIN_LOGIN_EMAIL`. If someone submits the static admin's `username` (e.g., `hybrid-admin`) or `phone`, it falls through to `handlePbkdf2Login` and checks the old database `password_hash` instead of the `ADMIN_LOGIN_PASSWORD` secret.
- **How to fix:**
  1. Add `email_normalized: string | null` to `UserRow` and include `email_normalized` in the `SELECT` queries in `handleStaticAdminLogin` and `handlePbkdf2Login`.
  2. In `handlePbkdf2Login`, when `isHybridAdminStaffMode(c.env)` is true and the matched row has `role === "ADMIN"` and `email_normalized === normalizeEmail(c.env.ADMIN_LOGIN_EMAIL)`, reject it through the same invalid-credentials path (increment rate limit, record failed attempt, throw `401 AUTH_INVALID_CREDENTIALS`).
- **Status:** Fixed & Verified

### 3. Login errors leak raw internal error messages
- **Location:** `apps/api/src/routes/auth.ts:L278-282`, `apps/api/src/routes/auth.ts:L383-387`
- **What this is:** Error handling on public `POST /api/v1/auth/login`.
- **Root cause & reproduction:** Two `try/catch` blocks catch unexpected errors and re-throw `new ApiError(500, "INTERNAL_ERROR", "Login error: " + msg)` / `"Auth error: " + msg`. This bypasses `app.onError` → `unhandledErrorBody`, exposing raw database or runtime messages to unauthenticated callers.
- **How to fix:** Remove both `try/catch` wrappers so unexpected errors flow directly to Hono's `app.onError` handler, which logs details server-side and returns `"An unexpected error occurred."`.
- **Status:** Fixed & Verified

### 4. Cancelling a wash job overwrites paid status and ignores concurrent edits
- **Location:** `apps/api/src/routes/wash-jobs.ts:L1314-1420`
- **What this is:** `POST /api/v1/wash-jobs/:id/cancel` cancels an unfinished wash job and releases reserved coupons/rewards.
- **Root cause & reproduction:**
  1. It does not check whether `paid_amount_minor > refunded_amount_minor`. Cancelling a paid `WAITING`/`IN_PROGRESS`/`PAUSED` job sets `payment_status = 'CANCELLED'` while leaving the payment row and redeemed Wash Card intact.
  2. It executes a D1 batch without guarding child mutations on `wash_jobs.status = 'CANCELLED' AND version = job.version + 1` and without checking `results[0]?.meta.changes === 0`. A stale concurrent cancel still releases coupons/rewards and returns `200`.
- **How to fix:**
  1. Select `paid_amount_minor, refunded_amount_minor` on `job` and throw `409 INVALID_JOB_STATUS` if `paid_amount_minor > refunded_amount_minor`.
  2. Guard every child `UPDATE`/`INSERT` and the audit entry (`auditStatementIf`) on `EXISTS (SELECT 1 FROM wash_jobs WHERE id = ? AND organization_id = ? AND status = 'CANCELLED' AND version = ?)`.
  3. Check `(results[0]?.meta.changes ?? 0) === 0` and throw `409 RESOURCE_CONFLICT`.
- **Status:** Fixed & Verified

### 5. Retrying a payment with benefits returns the wrong JSON shape
- **Location:** `apps/api/src/routes/payments.ts:L980-981`, `apps/api/src/routes/payments.ts:L1856-1859`
- **What this is:** Idempotent replay on `POST /api/v1/payments` when `benefits.replaceExisting` is true.
- **Root cause & reproduction:** Normal responses wrap the payload in `{ data: ..., success: true }`. Both replay branches return `c.json(JSON.parse(replay.response_body_json!), 201)` directly without `{ data, success: true }`, so the frontend `api()` unwrap (`envelope.data`) returns `undefined`.
- **How to fix:** Return `c.json({ data: JSON.parse(replay.response_body_json!), idempotentReplay: true, success: true }, 201)` in both places.
- **Status:** Fixed & Verified

### 6. Stacking a Wash Card with a referral reward over-deducts the customer's wallet
- **Location:** `apps/api/src/routes/payments.ts:L772-776`, `apps/api/src/routes/payments.ts:L1353-1435`
- **What this is:** Applying a free Wash Card alongside a referral reward when `wash_card.allow_stacking` is enabled.
- **Root cause & reproduction:** `newReward.amountMinor` is capped against `subtotal - coupon - referral` **before** `washCardDiscountMinor` is computed. `calculateBill` subtracts `washCardDiscountMinor` first, so on a ₹500 bill with a ₹300 Wash Card and ₹300 reward, `calculateBill` only applies ₹200 of reward, but Step 14 deducts the full ₹300 from `referral_rewards`.
- **How to fix:**
  1. Compute `washCardDiscountMinor` **before** capping `rewardDiscountMinor` and `manualDiscountMinor` in the shared `validateJobBenefits()` service.
  2. Ensure `newReward.amountMinor` equals `bill.rewardDiscountMinor`, and skip creating 0-amount reward reserve/redeem mutations when `bill.rewardDiscountMinor === 0`.
- **Status:** Fixed & Verified

### 7. Reports and dashboard put early-morning revenue on the wrong day
- **Location:** `apps/api/src/routes/reports.ts:L55-145`
- **What this is:** Daily revenue, profit, dashboard KPIs, and CSV/PDF report exports.
- **Root cause & reproduction:** Reports compute "today" in UTC and filter timestamps with `substr(paid_at, 1, 10)` in UTC, whereas Payments filters using `business.timezone` (`Asia/Kolkata`, UTC+5:30) and expenses store local `YYYY-MM-DD` dates. Any wash paid between 00:00 and 05:30 IST is counted on the previous day.
- **How to fix:**
  1. Extract `zonedMidnightUtc`, `addDays`, `zonedTodayDate`, `zonedDateRangeUtc`, and `formatLocalDate` into `apps/api/src/services/timezone.ts`.
  2. Reuse them in `payments.ts` and `reports.ts`.
  3. Load `business.timezone` in dashboard summary, report GETs, and report exports, and compare timestamp columns against `[fromUtc, toExclusiveUtc)` (keeping `expenses.expense_date BETWEEN ? AND ?`).
  4. Build daily `revenue` report rows by grouping successful `payments` and `refunds` in `[fromUtc, toExclusiveUtc)` by `formatLocalDate(ts, timeZone)`.
- **Status:** Fixed & Verified

### 8. New Wash hides returning customers' vehicles once the shop has over 50 cars
- **Location:** `apps/web/src/pages/new-wash.tsx:L113`, `apps/web/src/pages/new-wash.tsx:L169-171`
- **What this is:** Step 2 ("Vehicle") of the New Wash wizard.
- **Root cause & reproduction:** It fetches only `/vehicles?limit=50` (the 50 most recently washed vehicles globally) and filters by `customerId` client-side. Any returning customer whose car is outside the latest 50 shows "No active vehicles", and re-adding it fails with `409 DUPLICATE_VEHICLE`.
- **How to fix:** Fetch `/customers/${customerId}` when a customer is selected (that endpoint already returns all vehicles for that customer) and filter active vehicles from `selectedCustomerDetail.data?.vehicles`.
- **Status:** Fixed & Verified

### 9. Customer reward balance goes negative after redeeming a reserved reward
- **Location:** `apps/api/src/routes/customers.ts:L282-290`
- **What this is:** `rewardBalance` calculation in `GET /api/v1/customers/:id`.
- **Root cause & reproduction:** The SQL sums `referral_reward_transactions` and subtracts **both** `RESERVE` and `REDEEM`. Completing a job writes a `REDEEM` transaction without a matching `RELEASE`, so a ₹100 reward that is earned (+100), reserved (−100), and redeemed (−100) displays as `−₹100.00`.
- **How to fix:** Query the authoritative `referral_rewards` table directly: `SELECT COALESCE(SUM(remaining_amount_minor), 0) AS balance_minor FROM referral_rewards WHERE organization_id = ? AND customer_id = ? AND status = 'AVAILABLE'`.
- **Status:** Fixed & Verified

### 10. Going Previous then Next breaks Page 3+ on all four paginated lists
- **Location:** `apps/web/src/pages/customers.tsx:L117-126`, `apps/web/src/pages/vehicles.tsx:L83-92`, `apps/web/src/pages/invoices.tsx:L83-92`, `apps/web/src/pages/payments.tsx:L170-180`
- **What this is:** Cursor-based pagination state management across Customers, Vehicles, Invoices, and Payments.
- **Root cause & reproduction:** `goPrevious` leaves old forward cursors in `cursorHistory`, and `goNext` blindly appends `[...prev, nextCursor]`. Navigating Page 1 → 2 → 1 → 2 → 3 writes the Page 2 cursor again at index 2, so Page 3 displays Page 2's rows.
- **How to fix:** Extract a shared `useCursorPagination` hook in `apps/web/src/hooks/use-cursor-pagination.ts` where `goNext` truncates forward history with `[...prev.slice(0, page), nextCursor]`, and use it across all four pages.
- **Status:** Fixed & Verified

### 11. Shared promise cache crashes concurrent reverse-geocode calls in Cloudflare Workers
- **Location:** `apps/api/src/services/geocode.ts:L157-189`
- **What this is:** Module-level `inFlightMap` attempting to deduplicate simultaneous reverse-geocode calls.
- **Root cause & reproduction:** In Cloudflare Workers, awaiting a `fetch`/KV promise started by another HTTP request throws `Cannot perform I/O on behalf of a different request`. Two staff capturing location at the same shop at the same second trigger a 500 error.
- **How to fix:** Remove `inFlightMap` completely. KV caching and the `NominatimThrottle` Durable Object already handle caching and throttling safely across requests.
- **Status:** Fixed & Verified

### 12. Invoice replays and history endpoints leak unmasked customer phone numbers to staff
- **Location:** `apps/api/src/routes/invoices.ts:L186-211`, `apps/api/src/routes/customers.ts:L655`, `apps/api/src/routes/vehicles.ts:L576`
- **What this is:** Staff phone-number masking on invoice responses.
- **Root cause & reproduction:** Both idempotent replay returns in `POST /wash-jobs/:id/invoice` return raw unmasked rows. Customer and vehicle `/history` endpoints call `maskPhoneSnapshotRow` instead of `maskInvoiceSnapshotRow`, leaving raw `customerPhone` inside `invoice_snapshot_json`.
- **How to fix:** Apply `maskInvoiceSnapshotRow(row, auth.role)` to both invoice replay returns and to the invoice arrays in customer/vehicle history.
- **Status:** Fixed & Verified

---

## Should Fix

### 13. Wash detail timer drops paused time on resume and never auto-refreshes
- **Location:** `apps/web/src/pages/wash-job-detail.tsx:L103-105`, `apps/web/src/pages/wash-job-detail.tsx:L133-157`
- **What this is:** Client-side live timer calculation and 30-second background sync interval.
- **Root cause & reproduction:**
  1. `liveTimer` clears `pausedFrom` on `RESUME` without adding the elapsed paused interval to `paused`, so paused duration disappears once resumed.
  2. The 30-second sync `useEffect` depends on `[id, job, timer]`. Because `job` and `timer` are new object references on every 1-second clock tick, the interval is cleared every second and never fires.
- **How to fix:**
  1. Implement `liveTimer` on top of `calculateTimer` from `@washpro/domain` (clamping `now` to the latest event timestamp to tolerate clock skew).
  2. Narrow the sync `useEffect` dependencies to `[id, jobStatus, reloadJob, reloadTimer]`.
- **Status:** Fixed & Verified

### 14. Three screens read database columns that do not exist
- **Location:** `apps/web/src/pages/dashboard.tsx:L170`, `apps/web/src/pages/customer-detail.tsx:L368`, `apps/web/src/pages/customer-detail.tsx:L416`, `apps/web/src/pages/vehicle-detail.tsx:L150`
- **What this is:** Queue and history cards on Dashboard, Customer Detail, and Vehicle Detail.
- **Root cause & reproduction:**
  1. `wash_jobs` has no `primary_service_name_snapshot` column (service names live in `wash_job_items`).
  2. `customer-detail.tsx` reads `referral.referrer_reward_minor`, while the DB column is `reward_amount_minor`.
- **How to fix:**
  1. Add a correlated scalar subquery for `primary_service_name_snapshot` in `GET /wash-jobs`, `GET /customers/:id/wash-jobs`, and `GET /vehicles/:id/history`.
  2. Update `customer-detail.tsx` to read `referral.reward_amount_minor ?? referral.referrer_reward_minor ?? 0`.
- **Status:** Fixed & Verified

### 15. Nightly photo cleanup stops deleting expired files once 500 photos exist
- **Location:** `apps/api/src/services/maintenance.ts:L113-163`
- **What this is:** Scheduled daily maintenance job enforcing retention policies for photos, location captures, and temporary files.
- **Root cause & reproduction:** Queries use `LIMIT 500` (photos/temp) and `LIMIT 1000` (locations) with no `ORDER BY` and no expiration filter in SQL, then filter age in JavaScript. Once more than 500 newer photos exist, expired ones can fall outside the slice indefinitely.
- **How to fix:** Filter expired rows in SQL using `julianday(...) < julianday(?) - MAX(1, COALESCE(CAST(bs.value_text AS INTEGER), <fallback>))` and order oldest-first (`ORDER BY ... ASC`) before `LIMIT`, keeping the JS check as defense-in-depth.
- **Status:** Fixed & Verified

### 16. Concurrent job completion or reward edits corrupt cached stats and ledger rows
- **Location:** `apps/api/src/routes/wash-jobs.ts:L1127-1180`, `apps/api/src/routes/referrals.ts:L149-256`
- **What this is:** Optimistic-locking batches for `POST /wash-jobs/:id/complete` and `POST /referrals/rewards/:id/{adjust,cancel}`.
- **Root cause & reproduction:** D1 batches do not roll back when an `UPDATE ... WHERE version = ?` affects 0 rows. A losing concurrent `/complete` still increments customer visit/spend totals and emits audit rows; a losing reward adjust/cancel still inserts a ledger row and returns `200`.
- **How to fix:** Guard every secondary statement and audit entry (`auditStatementIf`) on the parent row's new `version` and status, and throw `409 RESOURCE_CONFLICT` when `(results[0]?.meta.changes ?? 0) === 0`.
- **Status:** Fixed & Verified

### 17. Benefit validation and payment recording are heavily duplicated and oversized
- **Location:** `apps/api/src/routes/payments.ts:L510-1885`, `apps/api/src/routes/wash-jobs.ts:L547-799`
- **What this is:** Duplicated coupon/referral/reward/manual-discount/Wash-Card validation between `verify-benefits` and `POST /payments`, plus referral qualification SQL repeated in three places.
- **Root cause & reproduction:** Changes applied to one path drift from the other (e.g., Finding #6).
- **How to fix:** Extract `validateJobBenefits()` and `buildReferralQualificationStatements()` into `apps/api/src/services/benefits.ts` and reuse them in `payments.ts` and `wash-jobs.ts`.
- **Status:** Fixed & Verified

### 18. Duplicate routes, duplicate currency table, and leftover legacy list branches
- **Location:** `apps/api/src/routes/vehicle-makes.ts`, `apps/api/src/routes/vehicle-models.ts`, `apps/web/src/pages/settings.tsx:L17-28`, `apps/api/src/app.ts:L113-131`, `packages/contracts/src/schemas.ts`, and legacy list branches in `payments.ts`/`invoices.ts`/`vehicles.ts`.
- **What this is:** Near-identical files and duplicated helpers.
- **How to fix (keeping backward-compatible tested contracts):**
  1. Extract `createVehicleAttributeRoutes(table)` into `apps/api/src/routes/vehicle-attributes.ts` and make `vehicle-makes.ts`/`vehicle-models.ts` thin wrappers.
  2. Replace the duplicated 150-currency list and `isValidCurrency` in `apps/web/src/pages/settings.tsx` with `validateCurrencyCode` from `@washpro/domain`.
  3. Remove confirmed-unused contract exports (`vehicleModelSuggestQuerySchema`, `ApiListSuccess`, `appliedBenefitsSchema`, `AppliedBenefits`).
  4. **Kept intentionally for contract/test compatibility:** temporary pre-pagination bare-array list branches in `vehicles.ts`/`invoices.ts`/`payments.ts`, `/api/v1/admin/staff` (tested by `auth.test.ts` and `hybrid-auth.test.ts`), and `paginationSchema` (tested by `schemas.test.ts`).
- **Status:** Fixed & Verified

---

## Nice to Have

### 19. Zero-amount payment with partial benefits returns a misleading `STALE_VERSION` error
- **Location:** `apps/api/src/routes/payments.ts:L941-950`, `apps/api/src/routes/payments.ts:L1871-1878`
- **What this is:** Amount validation when `benefits.replaceExisting` is true and `bill.totalAmountMinor > 0`.
- **Root cause & reproduction:** The schema allows `amountMinor: 0` when benefits are attached, and the route only checks `amountMinor > bill.totalAmountMinor`. Sending `0` hits SQLite's `CHECK (amount_minor > 0)` and gets mapped to `409 STALE_VERSION`.
- **How to fix:** Reject `parsed.data.amountMinor <= 0` with `422 PAYMENT_AMOUNT_INVALID` when `bill.totalAmountMinor > 0`.
- **Status:** Fixed & Verified

### 20. Staff Payments page fires a 403 `/settings` call, and refund creation queries the wrong table
- **Location:** `apps/web/src/pages/payments.tsx:L201-203`, `apps/api/src/routes/payments.ts:L2423-2432`
- **What this is:** Settings lookup for the Refund button and the post-insert query in `POST /api/v1/payments/:id/refund`.
- **Root cause & reproduction:**
  1. `useApiData("/settings")` runs for staff too, triggering a 403 error on every visit.
  2. `POST /payments/:id/refund` queries `SELECT * FROM payments WHERE id = ?` with the new **refund** ID, returning `null` and falling back to `{ id }`.
- **How to fix:**
  1. Pass `isAdmin` as the `enabled` flag to `useApiData("/settings", isAdmin)`.
  2. Query `SELECT * FROM refunds WHERE id = ? AND organization_id = ?` in `POST /payments/:id/refund`.
- **Status:** Fixed & Verified

---

## Smaller Deferred Items (Documented for Reference)

These 8 minor items were noted in the audit and left deferred:
1. `GET /auth/session` returns `auth.userName` (`full_name`) in `user.username`.
2. `PATCH /vehicles/:id` does not catch `normalizeRegistration` errors, omits an org check on `customerId`, and audits normal edits as `VEHICLE_OWNERSHIP_CHANGED`.
3. `POST /wash-jobs` sequence collision returns 500 instead of 409/retry.
4. `DELETE /uploads/:id` deletes from `UPLOADS` even for `INVOICE_PDF` and skips the `business_settings` logo link check.
5. `PATCH /users/:id`, `PATCH /services/:id`, and `PATCH /coupons/:id` miss `UNIQUE` → 409 mapping.
6. `POST /users/:id/reset-password` runs its `UPDATE` statements separately instead of in a single batch.
7. `GET /customers/:id/wash-jobs` computes `hasMore` using `LIMIT` instead of `LIMIT + 1` (false positive on exact page boundaries).
8. Staff Dashboard hardcodes `duration(0)` for average wash time.

---

## Verification Results

All checks passed locally and both Workers were deployed to production on `2026-12-26`.

### Finding #1 verification (intentionally untouched)
- `git diff --stat apps/api/src/services/gmail.ts apps/api/src/services/invoice-email.ts apps/api/test/gmail.test.ts apps/api/test/invoice-email.test.ts` → **empty** (no changes made).

### TypeScript typecheck
- `@washpro/contracts`: `0` errors (exit 0)
- `@washpro/domain`: `0` errors (exit 0)
- `@washpro/api`: `0` errors (exit 0) — `apps/api/test/invoice-pdf.test.ts` updated to use Web Streams `DecompressionStream` instead of `node:zlib`
- `@washpro/web`: `0` errors (exit 0)

### Automated tests
- `@washpro/contracts`: **1/1 files, 28/28 passed**
- `@washpro/domain`: **10/10 files, 77/77 passed**
- `@washpro/web`: **34/34 files, 723/723 passed**
- `@washpro/api`: **43/43 files, 398/398 passed** (`--maxWorkers=1`, exit 0)
- `scripts` (deployment & migration safety): **42/42 passed** (exit 0)

### Build, preflight, dry-run, and hygiene
- Production deploy preflight (`validate-production-deploy.mjs`): **passed** (exit 0)
- `@washpro/web` production build (`vite build`): **passed** (exit 0)
- `@washpro/api` `wrangler deploy --dry-run --env=""`: **passed** (exit 0; Total Upload `1940.48 KiB / gzip: 407.01 KiB`)
- `git diff --check`: **passed** (exit 0)

### Deployment & Post-Deploy Endpoint Checks (2026-12-26)
- Remote D1 `washpro-dev`: `0022_session_login_location.sql` confirmed applied (`No migrations to apply!`)
- API Worker (`car-wash`): deployed — Version ID `fa591b0f-5368-4372-a2c8-a66fe4fd57d5`
- Web Worker (`washpro-web`): deployed — Version ID `ae9ea0f8-9698-4cec-972a-a847ada0e592`
- `GET /login` → `HTTP 200 text/html`
- `POST /api/v1/auth/login` (invalid credentials) → `HTTP 401 application/json` (`AUTH_INVALID_CREDENTIALS`)
- `GET /invoice/test` → `HTTP 404 application/json` (`RESOURCE_NOT_FOUND`)
- `POST /api/v1/auth/session/location` (no session) → `HTTP 401 application/json` (`AUTH_SESSION_EXPIRED`)

### Notes on hardening beyond initial draft
- `apps/api/src/services/audit.ts`: added optional `readonly id?: string` to `AuditInput` (defaults to `crypto.randomUUID()`).
- `apps/api/src/routes/wash-jobs.ts`:
  - `POST /:id/complete` now gates `INSERT INTO timer_events` on `AND changes() > 0` immediately after `UPDATE wash_jobs`, and gates subsequent statements (`coupon_redemptions`, `customers`, `vehicles`, `auditStatementIf`, `referral_rewards`, `referral_reward_transactions`) on `EXISTS (SELECT 1 FROM timer_events WHERE id = ?)` with `[eventId]`.
  - `POST /:id/cancel` now writes `auditStatementIf` with explicit `id: cancelAuditId` immediately after `UPDATE wash_jobs` gated on `changes() > 0`, and gates all subsequent child statements on `EXISTS (SELECT 1 FROM audit_logs WHERE id = ?)` with `[cancelAuditId]`.
- `apps/api/src/routes/referrals.ts`: `/rewards/:id/adjust` and `/rewards/:id/cancel` gate ledger `INSERT` on `changes() > 0` and audit on `EXISTS (SELECT 1 FROM referral_reward_transactions WHERE id = ?)`.
