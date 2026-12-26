# SECURITY.md — WashPro Security Rules

## Authentication

### Production (static_admin mode)

- Single admin account identified by `ADMIN_LOGIN_EMAIL` (`xpersscarwash@gmail.com`)
- Password verified against `ADMIN_LOGIN_PASSWORD` secret using constant-time comparison
- Set via `APP_ENV=production`, `AUTH_MODE=static_admin`

### Production (hybrid_admin_staff mode, default)

- Identifiers matching `ADMIN_LOGIN_EMAIL` are always authenticated against the static admin credentials — the identifier is reserved and a database user can never shadow it
- All other identifiers use the PBKDF2 database path: normalized username/email/phone lookup, constant-time password verification, status checks (DISABLED/LOCKED rejected), sessions carry the user's organization/role/permissions
- Legacy pre-100k-iteration PBKDF2 hashes (e.g. 600,000) fail safely with the same generic invalid-credentials error; they are never auto-rewritten and require an authorized password reset
- In hybrid mode the static administrator cannot change their password through the API: the change-password request is rejected with `403 STATIC_ADMIN_PASSWORD_MANAGED_EXTERNALLY` (message: "The static administrator password is managed through the deployment secret.") and no database hash, session or audit record is touched. Changing the password requires updating the protected Cloudflare secret

### Development / testing

- PBKDF2-SHA256 hashed passwords in D1
- Test environment sets `APP_ENV=test` in vitest config to use PBKDF2 path
- Multiple users with role-based access

## Session management

| Property    | Value                                                            |
| ----------- | ---------------------------------------------------------------- |
| Cookie name | `__Host-washpro_session`                                         |
| HttpOnly    | Yes                                                              |
| Secure      | Yes                                                              |
| SameSite    | Strict                                                           |
| Path        | `/`                                                              |
| Session TTL | 28,800 seconds (8 hours), configurable via `SESSION_TTL_SECONDS` |

- Session token is random, hashed with HMAC using `SESSION_PEPPER` before storage
- CSRF token derived from session token + `CSRF_SECRET`, sent as `x-csrf-token` header
- CSRF required for POST, PUT, PATCH, DELETE
- Disabling an account revokes all sessions for that user
- Password changes/resets revoke all sessions for that user

## Password policy

- Minimum 12 characters
- Enforced by `passwordPolicyError()` in `apps/api/src/security/passwords.ts`
- PBKDF2-SHA256 hashing with 100,000 iterations
- Constant-time comparison via `timingSafeEqual` (Web Crypto API)

## Rate limiting

- Login attempts: 8 per 15-minute window per identifier+IP
- Implemented via KV (`env.CACHE`)
- Key: `login:{sha256(identifier:ip)}`, TTL: 900 seconds

## CSRF protection

- Token generated from session token + CSRF_SECRET using HMAC
- Required on all state-changing requests (POST, PUT, PATCH, DELETE)
- Validated by `requireSession` middleware
- Same-origin requests exempt from origin check (no Origin header)

## Origin validation

- `ALLOWED_ORIGINS` env var controls which origins can make state-changing requests
- Current: `https://washpro-web.xpersscarwash.workers.dev` and the Pages URL
- `assertAllowedOrigin()` in `apps/api/src/http/request.ts`

## Audit logging

- All sensitive operations logged via `auditStatement()` to `audit_logs` table
- Sensitive keys redacted: password, token, secret, authorization, cookie, card, PIN
- Severity levels: INFO, WARNING, CRITICAL
- Fields: action, record_type, record_id, reason, previous/new value JSON, user_id, IP, user_agent, timestamp

### Must NOT be logged

- Passwords (plaintext or hashed)
- Session tokens
- CSRF tokens
- Secrets
- API credentials
- Full authorization headers

## Authorization

### Middleware chain (applied in order)

1. `requireSession` — validates session cookie, checks expiry, enforces CSRF
2. `requireAdmin` — restricts to ADMIN role
3. `requirePermission(permission)` — checks specific permission

### Admin-only actions

- Staff/user management
- System settings
- Audit log access
- Report generation
- Service and pricing management

### Staff permissions

Granular permissions listed in `PERMISSIONS` enum in `@washpro/contracts`. Examples:

- `wash_jobs.read`, `wash_jobs.create`, `wash_jobs.start`, `wash_jobs.complete`
- `customers.read`, `customers.create`
- `payments.create`, `payments.refund`
- `invoices.generate`, `invoices.send`

## Last-admin protection

The `assertNotLastAdmin()` function prevents disabling or demoting the last active ADMIN user. This is checked in:

- Account disable (`POST /api/v1/users/:id/disable`)
- Role change from ADMIN to STAFF (`PATCH /api/v1/users/:id`)

## API Worker isolation

- `workers_dev: false` — the API is never publicly accessible
- Only reachable via the web Worker's service binding
- Frontend must use same-origin relative URLs (`/api/v1/...`)
- Never expose `car-wash.xpersscarwash.workers.dev` in frontend code, CSP, or documentation

## Dev/CI secrets

- `.dev.vars` for local development (gitignored)
- Vitest config provides test values for `CSRF_SECRET`, `SESSION_PEPPER`, `BOOTSTRAP_TOKEN`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`
- Vitest overrides `APP_ENV` to `"test"` to disable static_admin mode
- Production secrets are NEVER used in tests

## Invoice email sending

- `POST /api/v1/invoices/:id/send-email` requires session auth, CSRF, and the `invoices.send` permission — ADMIN passes via role; STAFF accounts pass when the administrator has granted `invoices.send` (assignable per-user in the Staff page, which exposes every permission)
- Emails are sent through the official Gmail REST API (`gmail.googleapis.com`) using OAuth2 refresh-token grant — no SMTP credentials, no browser automation
- `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` are server-side secrets; `GMAIL_SENDER_EMAIL` and `INVOICE_EMAIL_RATE_LIMIT` are plain vars
- The full sender identity is never exposed to clients: the API returns only `{ invoiceId, invoiceNumber, recipientEmail, sentAt }`
- The email carries the invoice PDF as an attachment only — it never contains invoice URLs or tokens
- Per-user rate limit (default 60/hour, KV-backed, hashed key) plus idempotency-key replay protection prevents duplicate sends
- Audit logs record `INVOICE_EMAIL_SENT` with recipient and message ID; Gmail credentials and access tokens are never logged or stored

## Invoice WhatsApp customer message

- `GET /api/v1/invoices/:id/whatsapp-action` requires session auth and the `invoices.send` permission — ADMIN passes via role; STAFF accounts pass when the administrator has granted `invoices.send`; GET requires no CSRF
- The API does not expose the customer's phone as a standalone response field; it returns only the authorized WhatsApp click-to-chat URL required for the communication action (`{ data: { whatsappUrl: string | null } }` — a pre-filled `https://wa.me/<digits>?text=<encoded message>` click-to-chat link built server-side in `apps/api/src/services/whatsapp.ts`). The URL necessarily contains the recipient's phone digits so the customer can receive the message; staff phone masking on all other surfaces is unchanged.
- The message is built from immutable invoice snapshot columns (customer name/phone, vehicle registration, payment status, total, currency, service name, referral code) — never from live DB rows
- The response contains the phone digits only inside the wa.me URL — never as a standalone field, never with the customer name, and never with any invoice URL/token/PDF
- Org scoping is enforced server-side; invoices outside the session organization return 404 without revealing existence
- No new secrets, vars, or Cloudflare resources are required; no outbound calls are made — wa.me is opened client-side in a new tab (`rel="noopener noreferrer"`)

## Staff login location capture

- New `STAFF` sessions start with `login_location_status = 'PENDING'` and clear any stale `users.last_login_location_place` / `last_login_location_at` so an old location is never paired with a new login timestamp; `ADMIN` sessions use `'NOT_REQUIRED'`.
- `POST /api/v1/auth/session/location` requires session auth + CSRF, works for any `STAFF` user regardless of `wash_jobs.create` permission, rejects non-STAFF callers with `403`, and strictly validates `{ latitude, longitude }` without echoing coordinates in error responses.
- Coordinates are reverse-geocoded server-side via `reverseGeocode()` (KV-cached, rate-limited per hashed user+IP identity). Raw latitude/longitude coordinates are never stored in D1 (`user_sessions`, `users`, `audit_logs`) — only the readable place name and server timestamp are persisted.
- Once captured (`CAPTURED`), the session's login location is immutable; subsequent calls return the recorded location without overwriting it.
- Admin login history (`GET /api/v1/users/login-history`) requires `requireAdmin` + `requirePermission("users.manage")` and is strictly scoped to the session organization.

## Hybrid OCR number plate reading (ANPR)

- `POST /api/v1/anpr/read` requires session auth, CSRF, and `wash_jobs.create` permission. It enforces a per-user/IP KV rate limit (60 requests/hour + 10 burst, hashed key) and strict Zod validation (JPEG/PNG/WebP data URLs ≤ ~400 KB; base64 payloads are never echoed in errors).
- Cropped plate images are processed strictly in-memory for Cloudflare Workers AI inference (`@cf/meta/llama-4-scout-17b-16e-instruct` with `@cf/google/gemma-3-12b-it` fallback) and are never persisted to R2, D1, KV, or audit logs.
- On-device fallback runs single-threaded `onnxruntime-web` with self-hosted Apache-2.0 PaddleOCR weights served from same-origin `/anpr/*` (immutable HTTP cache, zero third-party CDN calls).
- `apps/web/public/_headers` adds `'wasm-unsafe-eval'` to `script-src` (narrowest CSP token for WebAssembly compilation; does not enable `eval()` or `new Function()`). `connect-src 'self'` and COOP/COEP remain unchanged.
- OCR output is always treated as an untrusted suggestion: staff must visually confirm or edit the normalized registration number before any customer/vehicle lookup runs.

## Reporting security issues

Security-sensitive changes must be reviewed against this document before deployment. Any weakening of these rules requires explicit approval and an entry in `DECISIONS.md`.
