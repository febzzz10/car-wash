# Mobile ANPR — Cloudflare Cost and Limits

_Date: 2026-12-06. All limits below were read from the official Cloudflare documentation on **2026-12-06**, with the source URL next to each row. Free-plan behaviour can change; re-verify before relying on a headroom figure._

Legend: **[V]** = verified today from the cited source · **[A]** = estimate.

---

## 1. Correction to the Phase 0 audit

The Phase 0 audit flagged model downloads as a possible request-cost risk and marked the asset-served question as **[A]**. That is now resolved, and the answer is better than assumed:

> "Requests to static assets are free and unlimited. Requests to the Worker script … are billed according to Workers pricing. There is no additional cost for storing Assets."
> — `developers.cloudflare.com/workers/static-assets/billing-and-limitations/` **[V, 2026-12-06]**

So the 5.7 MiB of model files, served from `washpro-web`'s asset layer, cost **zero requests and zero storage**. The audit's worry (and its "consider Cloudflare edge cache" note) is withdrawn.

**One caveat, verified in this repo:** the free-tier 429-on-overage note applies to `run_worker_first` paths. This project does not use `run_worker_first` **[V: `apps/web/wrangler.jsonc`, `apps/web/src/worker.ts`]** — every request either matches an asset (free) or hits the script (`/api/*`, `/invoice/*`).

---

## 2. Free-plan allowances (verified 2026-12-06)

| Service | Free allowance | Source |
| --- | --- | --- |
| Workers — requests | 100,000/day (overage → error `1027`) | `developers.cloudflare.com/workers/platform/limits/` **[V]** |
| Workers — CPU | 10 ms/request | same **[V]** |
| Workers — static assets | 20,000 files/version, 25 MiB per file, **requests free and unlimited, storage free** | `workers/static-assets/billing-and-limitations/` **[V]** |
| Workers KV — reads | 100,000/day | `developers.cloudflare.com/kv/platform/pricing/` **[V]** |
| Workers KV — writes / deletes / list | 1,000/day each | same **[V]** |
| Workers KV — storage | 1 GB, 1,000 namespaces | same **[V]** |
| D1 — rows read | 5,000,000/day | `developers.cloudflare.com/d1/platform/pricing/` **[V]** |
| D1 — rows written | 100,000/day | same **[V]** |
| D1 — storage | 5 GB | same **[V]** |
| R2 — storage | 10 GB-month | `developers.cloudflare.com/r2/pricing/` **[V]** |
| R2 — Class A / Class B | 1M / 10M per month | same **[V]** |
| R2 — egress | free | same **[V]** |

**Account-level, shared:** every quota above is per Cloudflare account, not per feature. ANPR shares the pool with the rest of WashPro, including the existing geocode cache and the login rate limiter, which are the only current KV users **[V]**.

---

## 3. What one scan actually costs

Assumptions: the employee confirms a plate and the lookup resolves, worst case two API calls (`GET /customers?search=`, then `GET /vehicles?search=` if the customer list needs disambiguation). One scan = one confirmed plate; failed scans cost nothing.

| Resource | Per scan | Why |
| --- | --- | --- |
| Static-asset requests (model files) | **0 billed** | Free and unlimited **[V]**; browser cache after the first scan per device |
| Worker requests | **2–4** | One per Worker hop. A `/api/v1/...` call passes through `washpro-web` **and** `car-wash` via the service binding; a two-call lookup is therefore 4 **[A: hop accounting not separately verified]** |
| Workers CPU | ~0 ms attributable to ANPR | OCR runs on the phone; only the existing D1 query runs in the Worker |
| D1 rows read | **~10–40** | `customers` scan of the filtered page + one indexed lookup on `vehicles.registration_normalized` (unique index) **[V: query shape, `customers.ts:166-173`]** |
| D1 rows written | **0** | Lookup only. A scan that creates a vehicle writes through the existing `POST /vehicles` path, unchanged |
| KV ops | **0** | No cache, no lock, no rate-limit key |
| R2 ops / storage | **0** | No image upload; models are assets, not objects |
| D1 storage | **0** | No new tables |

---

## 4. Scenarios

Assumes every wash gets one confirmed scan and a single lookup call (2 Worker requests, 25 D1 rows read).

| Scenario | Scans/day | Worker req/day | % of 100k | D1 rows read/day | % of 5M | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| 1 shop × 50 washes | 50 | 100 | 0.1% | 1,250 | 0.03% | free, invisible |
| 1 shop × 150 washes | 150 | 300 | 0.3% | 3,750 | 0.08% | free, invisible |
| 10 shops × 150 washes | 1,500 | 3,000 | 3% | 37,500 | 0.8% | free |
| 50 shops × 150 washes | 7,500 | 15,000 | 15% | 187,500 | 3.8% | free |
| 50 shops × 300 washes | 15,000 | 30,000 | 30% | 375,000 | 7.5% | free |

Even the largest row leaves ~70% Worker headroom for existing traffic (logins, queue refresh, payments) and does **not** approach the 10 ms CPU limit, because no inference happens in the Worker.

**The limit that would break first is not ANPR's.** It is the account's existing Worker request volume. ANPR's marginal share at 50 shops is 15% of the daily allowance.

---

## 5. Traps to avoid

| Trap | Effect | Rule |
| --- | --- | --- |
| Adding a KV write per scan (e.g. "ANPR used" flag or a lookup rate limiter) | KV free tier is **1,000 writes/day** **[V]**. 10 shops × 150 washes = 1,500 → half the daily writes gone, and an unrelated feature fails at 09:00 | **No new KV writes in the scan path.** `checkRateLimit` is not added to the lookup. Existing auth middleware is the only write source |
| Reusing `/uploads/photo` to keep scans | R2 Class A ops + storage + a `file_assets` row per scan | No upload. Ever. By default |
| Caching OCR output in D1 "for analytics" | Rows written (100k/day, shared) and new migration | Deferred until explicitly requested |
| Persisting scans in the wizard draft | Draft writes go to browser storage, not Cloudflare — but a stale plate can be restored into another customer's wash | Scan state is not drafted |
| Putting 20k+ model files in a version | 20,000 files/version **[V]** — a single model is 2–4 files, so this is only a risk if a model zoo is committed | One model, versioned by filename |
| A model file > 25 MiB | Deploy rejects | Current stack is 2.74 MiB max **[V]** |

---

## 6. Operational cost of shipping it

| Item | Cost |
| --- | --- |
| New Cloudflare resources | **none** (no D1, KV, R2, DO, Worker, Pages, secret) |
| New bindings / wrangler changes | **none** |
| Deploy size delta | ≈ **5.7 MiB** of static assets re-uploaded on every web deploy **[A: wrangler upload time, not billed]** |
| Bandwidth | static assets have no storage/egress charge on the free plan **[V]**; a phone re-downloading 5.7 MiB on 4G is a user-experience cost, not an account cost |
| Billable overage | none at any realistic volume in §4; if the account already exceeds 100k requests/day, ANPR makes that worse by a few percent, not by a step change |

---

## 7. What must be re-verified before release

1. Re-read the three pricing pages and confirm the limits have not changed since 2026-12-06.
2. Confirm in the Cloudflare dashboard that the account's current daily Worker request volume leaves ≥ 20% headroom.
3. Confirm the deployed asset response headers for `/anpr/*` (`cache-control`, `content-type`, compression) — measured, not assumed.
4. Confirm service-binding hop counting for a single `/api/v1/...` call, so §3's "2–4 requests" becomes an exact number.
5. Confirm KV write volume before adding anything to the scan path (expected: nothing added).
