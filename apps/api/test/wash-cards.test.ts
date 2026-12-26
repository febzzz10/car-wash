import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";

const adminRawToken = "wash-cards-admin-session";
const staffRawToken = "wash-cards-staff-session";
const ts = "2026-08-15T10:00:00.000Z";

let seq = 0;
function nextTag() {
  seq += 1;
  return `${seq}-${Math.random().toString(36).slice(2, 7)}`;
}

async function adminHeaders() {
  const csrf = await createCsrfToken(adminRawToken, env.CSRF_SECRET);
  return {
    "content-type": "application/json",
    cookie: `__Host-washpro_session=${adminRawToken}`,
    "x-csrf-token": csrf,
  };
}

async function staffHeaders() {
  const csrf = await createCsrfToken(staffRawToken, env.CSRF_SECRET);
  return {
    "content-type": "application/json",
    cookie: `__Host-washpro_session=${staffRawToken}`,
    "x-csrf-token": csrf,
  };
}

beforeEach(async () => {
  const [adminHash, staffHash] = await Promise.all([
    hashSessionToken(adminRawToken, env.SESSION_PEPPER),
    hashSessionToken(staffRawToken, env.SESSION_PEPPER),
  ]);

  const photoAssets = Array.from({ length: 24 }, (_, i) =>
    env.DB.prepare(
      "INSERT OR IGNORE INTO file_assets (id, organization_id, branch_id, bucket_name, object_key, mime_type, size_bytes, asset_type, access_level, upload_status, uploaded_by_user_id, created_at, ready_at, metadata_json) VALUES (?, 'org-wc', 'branch-wc', 'UPLOADS', ?, 'image/jpeg', 4, 'VEHICLE_LIVE_PHOTO', 'PRIVATE', 'READY', 'admin-wc', ?, ?, ?)",
    ).bind(
      `asset-wc-${i}`,
      `org-wc/wc-${i}.jpg`,
      ts,
      ts,
      JSON.stringify({ captureSource: "CAMERA", capturedAt: ts, width: 640, height: 480 }),
    ),
  );

  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-wc', 'WashPro Studio', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-other-wc', 'Other Studio', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, latitude, longitude, allowed_radius_meters, minimum_gps_accuracy_meters, created_at, updated_at) VALUES ('branch-wc', 'org-wc', 'MAIN', 'Main', 10, 76, 150, 50, ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, employee_code, employee_code_normalized, created_at, updated_at) VALUES ('admin-wc', 'org-wc', 'branch-wc', 'WC Admin', 'wc-admin', 'wc-admin', 'unused', 'ADMIN', 'ACTIVE', 'WCADM', 'wcadm', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, employee_code, employee_code_normalized, created_at, updated_at) VALUES ('staff-wc', 'org-wc', 'branch-wc', 'WC Staff', 'wc-staff', 'wc-staff', 'unused', 'STAFF', 'ACTIVE', '[\"customers.read\",\"vehicles.read\",\"wash_jobs.create\",\"wash_jobs.start\",\"wash_jobs.complete\",\"payments.create\"]', 'WCSTF', 'wcstf', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('sess-admin-wc', 'org-wc', 'admin-wc', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(adminHash, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('sess-staff-wc', 'org-wc', 'staff-wc', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(staffHash, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-wc-1', 'org-wc', 'branch-wc', 'Arjun Menon', 'arjun menon', '9876543207', '+919876543207', ?, ?, ?)",
    ).bind(ts, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicle_types (id, organization_id, code, name, created_at, updated_at) VALUES ('vt-wc-4w', 'org-wc', 'FOUR_WHEELER', 'Four Wheeler', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, make, model, created_at, updated_at) VALUES ('veh-wc-1', 'org-wc', 'cust-wc-1', 'vt-wc-4w', 'KL 07 CD 4412', 'KL07CD4412', 'Hyundai', 'Creta', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO services (id, organization_id, code, name, service_kind, base_price_minor, estimated_duration_minutes, is_taxable, created_at, updated_at) VALUES ('svc-wc-foam', 'org-wc', 'FOAM', 'Foam Wash', 'PRIMARY', 55000, 30, 0, ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO service_prices (id, organization_id, service_id, vehicle_type_id, price_minor, effective_from, created_at) VALUES ('sp-wc-foam', 'org-wc', 'svc-wc-foam', 'vt-wc-4w', 55000, '2026-01-01T00:00:00.000Z', ?)",
    ).bind(ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('set-wc-tax', 'org-wc', 'tax.enabled', 'BOOLEAN', 'false', ?)",
    ).bind(ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('set-wc-refunds', 'org-wc', 'payment.allow_refunds', 'BOOLEAN', 'true', ?)",
    ).bind(ts),
    ...photoAssets,
  ]);
});

let assetIdx = 0;
async function createJob(headers: Record<string, string>) {
  const id = `asset-wc-${assetIdx++}`;
  const res = await app.request(
    "/api/v1/wash-jobs",
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        customerId: "cust-wc-1",
        vehicleId: "veh-wc-1",
        assignedUserId: "staff-wc",
        primaryServiceId: "svc-wc-foam",
        addOnServiceIds: [],
        photoAssetId: id,
        location: { place: "Kakkanad, Kochi", capturedAt: ts },
        idempotencyKey: `wc-job-${nextTag()}-00000000`,
      }),
    },
    env,
  );
  expect(res.status).toBe(201);
  return (await res.json<{ data: { id: string; version: number } }>()).data;
}

async function startAndComplete(
  headers: Record<string, string>,
  jobId: string,
  version: number,
) {
  const s = await app.request(
    `/api/v1/wash-jobs/${jobId}/start`,
    { method: "POST", headers, body: JSON.stringify({ version }) },
    env,
  );
  expect(s.status).toBe(200);
  const v2 = (await s.json<{ data: { version: number } }>()).data.version;
  const c = await app.request(
    `/api/v1/wash-jobs/${jobId}/complete`,
    { method: "POST", headers, body: JSON.stringify({ version: v2 }) },
    env,
  );
  expect(c.status).toBe(200);
  return (await c.json<{ data: { version: number } }>()).data.version;
}

describe("Wash Card end-to-end API", () => {
  it("validates settings, awards stamps up to REWARD_READY, redeems 100% free, starts a new card, and masks phone for staff follow-ups", async () => {
    const headers = await adminHeaders();

    // Invalid stamps_required rejected
    const badSet = await app.request(
      "/api/v1/settings/wash_card",
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ settings: { "wash_card.stamps_required": 1 } }),
      },
      env,
    );
    expect(badSet.status).toBe(422);

    // Enable Wash Card: 2 washes -> 1 Foam Wash FREE, valid 90 days
    const okSet = await app.request(
      "/api/v1/settings/wash_card",
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          settings: {
            "wash_card.enabled": true,
            "wash_card.stamps_required": 2,
            "wash_card.validity_days": 90,
            "wash_card.reward_service_id": "svc-wc-foam",
            "wash_card.allow_stacking": false,
          },
        }),
      },
      env,
    );
    expect(okSet.status).toBe(200);

    // Wash 1: complete then pay -> stamp 1/2 (ACTIVE, oneAway)
    const j1 = await createJob(headers);
    await startAndComplete(headers, j1.id, j1.version);
    const p1 = await app.request(
      "/api/v1/payments",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          washJobId: j1.id,
          amountMinor: 55000,
          method: "UPI",
          employeeCode: "WCSTF",
          idempotencyKey: `wc-pay1-${nextTag()}-00000000`,
        }),
      },
      env,
    );
    expect(p1.status).toBe(201);

    const card1Res = await app.request(
      "/api/v1/wash-cards/vehicle/veh-wc-1",
      { headers },
      env,
    );
    expect(card1Res.status).toBe(200);
    const card1 = (
      await card1Res.json<{
        data: {
          card: { id: string; status: string; stamps_earned: number };
          progress: { isOneAway: boolean; isReady: boolean; headline: string };
        };
      }>()
    ).data;
    expect(card1.card.status).toBe("ACTIVE");
    expect(card1.card.stamps_earned).toBe(1);
    expect(card1.progress.isOneAway).toBe(true);
    expect(card1.progress.headline).toBe("1 more wash, then Foam Wash FREE");

    // Staff follow-ups masks phone number & whatsapp-action builds wa.me link
    const sHeaders = await staffHeaders();
    const followRes = await app.request(
      "/api/v1/wash-cards/follow-ups",
      { headers: sHeaders },
      env,
    );
    expect(followRes.status).toBe(200);
    const followData = (
      await followRes.json<{
        data: {
          oneAway: readonly {
            id: string;
            customer_phone_snapshot: string;
          }[];
        };
      }>()
    ).data;
    expect(followData.oneAway).toHaveLength(1);
    expect(followData.oneAway[0]!.customer_phone_snapshot).not.toContain(
      "9876543207",
    );

    const waRes = await app.request(
      `/api/v1/wash-cards/${card1.card.id}/whatsapp-action`,
      { headers: sHeaders },
      env,
    );
    expect(waRes.status).toBe(200);
    const waBody = await waRes.json<{
      data: { whatsappUrl: string | null };
    }>();
    expect(waBody.data.whatsappUrl).toContain("https://wa.me/919876543207?text=");
    expect(decodeURIComponent(waBody.data.whatsappUrl!)).toContain(
      "1 more wash, then Foam Wash FREE",
    );

    // Wash 2: pay BEFORE complete, then complete -> stamp 2/2 (REWARD_READY)
    const j2 = await createJob(headers);
    const s2 = await app.request(
      `/api/v1/wash-jobs/${j2.id}/start`,
      { method: "POST", headers, body: JSON.stringify({ version: j2.version }) },
      env,
    );
    const v2Start = (await s2.json<{ data: { version: number } }>()).data.version;
    const p2 = await app.request(
      "/api/v1/payments",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          washJobId: j2.id,
          amountMinor: 55000,
          method: "UPI",
          employeeCode: "WCSTF",
          idempotencyKey: `wc-pay2-${nextTag()}-00000000`,
        }),
      },
      env,
    );
    expect(p2.status).toBe(201);
    const c2 = await app.request(
      `/api/v1/wash-jobs/${j2.id}/complete`,
      { method: "POST", headers, body: JSON.stringify({ version: v2Start + 1 }) },
      env,
    );
    expect(c2.status).toBe(200);

    const card2Res = await app.request(
      "/api/v1/wash-cards/vehicle/veh-wc-1",
      { headers },
      env,
    );
    const card2 = (
      await card2Res.json<{
        data: {
          card: { id: string; status: string; stamps_earned: number };
          progress: { isReady: boolean };
        };
      }>()
    ).data;
    expect(card2.card.status).toBe("REWARD_READY");
    expect(card2.card.stamps_earned).toBe(2);
    expect(card2.progress.isReady).toBe(true);

    // Wash 3: Verify & redeem Wash Card for 100% FREE wash (amountMinor = 0)
    const j3 = await createJob(headers);
    const v3 = await startAndComplete(headers, j3.id, j3.version);

    const verifyRes = await app.request(
      `/api/v1/wash-jobs/${j3.id}/verify-benefits`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          expectedVersion: v3,
          benefits: { replaceExisting: true, useWashCard: true },
        }),
      },
      env,
    );
    expect(verifyRes.status).toBe(200);
    const verifyBody = await verifyRes.json<{
      data: {
        revised: { washCardDiscountMinor: number; totalAmountMinor: number };
      };
    }>();
    expect(verifyBody.data.revised.washCardDiscountMinor).toBe(55000);
    expect(verifyBody.data.revised.totalAmountMinor).toBe(0);

    const redeemRes = await app.request(
      "/api/v1/payments",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          washJobId: j3.id,
          amountMinor: 0,
          method: "UPI",
          expectedVersion: v3,
          benefits: { replaceExisting: true, useWashCard: true },
          idempotencyKey: `wc-redeem-${nextTag()}-00000000`,
        }),
      },
      env,
    );
    expect(redeemRes.status).toBe(201);

    // Redeemed card is REDEEMED and vehicle has no live card until next paid wash
    const oldCard = await env.DB.prepare(
      "SELECT status, redeemed_wash_job_id FROM wash_cards WHERE id = ?",
    )
      .bind(card2.card.id)
      .first<{ status: string; redeemed_wash_job_id: string | null }>();
    expect(oldCard!.status).toBe("REDEEMED");
    expect(oldCard!.redeemed_wash_job_id).toBe(j3.id);

    // Wash 4: Next paid wash starts a fresh ACTIVE card (1/2)
    const j4 = await createJob(headers);
    await startAndComplete(headers, j4.id, j4.version);
    const p4 = await app.request(
      "/api/v1/payments",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          washJobId: j4.id,
          amountMinor: 55000,
          method: "CASH",
          employeeCode: "WCSTF",
          idempotencyKey: `wc-pay4-${nextTag()}-00000000`,
        }),
      },
      env,
    );
    expect(p4.status).toBe(201);

    const card4Res = await app.request(
      "/api/v1/wash-cards/vehicle/veh-wc-1",
      { headers },
      env,
    );
    const card4 = (
      await card4Res.json<{
        data: { card: { id: string; status: string; stamps_earned: number } };
      }>()
    ).data;
    expect(card4.card.id).not.toBe(card2.card.id);
    expect(card4.card.status).toBe("ACTIVE");
    expect(card4.card.stamps_earned).toBe(1);

    // Full refund of Wash 4 reverses its stamp back to 0
    const p4Id = (await p4.json<{ data: { id: string } }>()).data.id;
    const refRes = await app.request(
      `/api/v1/payments/${p4Id}/refund`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          amountMinor: 55000,
          reason: "Customer refund reversal test",
          idempotencyKey: `wc-ref4-${nextTag()}-00000000`,
        }),
      },
      env,
    );
    expect(refRes.status).toBe(201);

    const cardAfterRefund = await env.DB.prepare(
      "SELECT stamps_earned, status FROM wash_cards WHERE id = ?",
    )
      .bind(card4.card.id)
      .first<{ stamps_earned: number; status: string }>();
    expect(cardAfterRefund!.stamps_earned).toBe(0);
    expect(cardAfterRefund!.status).toBe("ACTIVE");
  });
});
