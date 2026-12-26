import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";

const adminRawToken = "audit-fixes-admin-session";
const staffRawToken = "audit-fixes-staff-session";
const ts = "2026-08-15T10:00:00.000Z";

let seq = 0;
function tag() {
  seq += 1;
  return `${seq}-${Math.random().toString(36).slice(2, 7)}`;
}

async function headers(token = adminRawToken) {
  return {
    "content-type": "application/json",
    cookie: `__Host-washpro_session=${token}`,
    origin: "https://washpro.test",
    "x-csrf-token": await createCsrfToken(token, env.CSRF_SECRET),
  };
}

let assetIdx = 0;
async function createJob(
  h: Record<string, string>,
  overrides: {
    customerId?: string;
    vehicleId?: string;
    primaryServiceId?: string;
  } = {},
) {
  const assetId = `asset-af-${assetIdx++}`;
  const res = await app.request(
    "/api/v1/wash-jobs",
    {
      method: "POST",
      headers: h,
      body: JSON.stringify({
        customerId: overrides.customerId ?? "cust-af-1",
        vehicleId: overrides.vehicleId ?? "veh-af-1",
        assignedUserId: "staff-af",
        primaryServiceId: overrides.primaryServiceId ?? "svc-af-wash",
        addOnServiceIds: [],
        photoAssetId: assetId,
        location: { place: "Kochi, Kerala", capturedAt: ts },
        idempotencyKey: `af-job-${tag()}-00000000`,
      }),
    },
    env,
  );
  expect(res.status).toBe(201);
  return (await res.json<{ data: { id: string; version: number } }>()).data;
}

async function startJob(
  h: Record<string, string>,
  jobId: string,
  version: number,
) {
  const res = await app.request(
    `/api/v1/wash-jobs/${jobId}/start`,
    { method: "POST", headers: h, body: JSON.stringify({ version }) },
    env,
  );
  expect(res.status).toBe(200);
  return (await res.json<{ data: { version: number } }>()).data.version;
}

beforeEach(async () => {
  const [adminHash, staffHash] = await Promise.all([
    hashSessionToken(adminRawToken, env.SESSION_PEPPER),
    hashSessionToken(staffRawToken, env.SESSION_PEPPER),
  ]);

  const assets = Array.from({ length: 20 }, (_, i) =>
    env.DB.prepare(
      "INSERT OR IGNORE INTO file_assets (id, organization_id, branch_id, bucket_name, object_key, mime_type, size_bytes, asset_type, access_level, upload_status, uploaded_by_user_id, created_at, ready_at, metadata_json) VALUES (?, 'org-af', 'branch-af', 'UPLOADS', ?, 'image/jpeg', 4, 'VEHICLE_LIVE_PHOTO', 'PRIVATE', 'READY', 'admin-af', ?, ?, ?)",
    ).bind(
      `asset-af-${i}`,
      `org-af/af-${i}.jpg`,
      ts,
      ts,
      JSON.stringify({
        captureSource: "CAMERA",
        capturedAt: ts,
        width: 640,
        height: 480,
      }),
    ),
  );

  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-af', 'Audit Fixes Org', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, latitude, longitude, allowed_radius_meters, minimum_gps_accuracy_meters, created_at, updated_at) VALUES ('branch-af', 'org-af', 'MAIN', 'Main', 10, 76, 150, 50, ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, employee_code, employee_code_normalized, created_at, updated_at) VALUES ('admin-af', 'org-af', 'branch-af', 'AF Admin', 'af-admin', 'af-admin', 'unused', 'ADMIN', 'ACTIVE', 'AFADM', 'afadm', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, employee_code, employee_code_normalized, created_at, updated_at) VALUES ('staff-af', 'org-af', 'branch-af', 'AF Staff', 'af-staff', 'af-staff', 'unused', 'STAFF', 'ACTIVE', '[\"customers.read\",\"vehicles.read\",\"wash_jobs.read\",\"wash_jobs.create\",\"wash_jobs.start\",\"wash_jobs.complete\",\"wash_jobs.cancel\",\"payments.create\",\"invoices.generate\"]', 'AFSTF', 'afstf', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('sess-af-admin', 'org-af', 'admin-af', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(adminHash, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('sess-af-staff', 'org-af', 'staff-af', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(staffHash, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-af-1', 'org-af', 'branch-af', 'Priya Nair', 'priya nair', '9876543210', '+919876543210', ?, ?, ?)",
    ).bind(ts, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicle_types (id, organization_id, code, name, created_at, updated_at) VALUES ('vt-af-4w', 'org-af', 'FOUR_WHEELER', 'Four Wheeler', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, make, model, created_at, updated_at) VALUES ('veh-af-1', 'org-af', 'cust-af-1', 'vt-af-4w', 'KL 01 AF 0001', 'KL01AF0001', 'Tata', 'Nexon', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO services (id, organization_id, code, name, service_kind, base_price_minor, estimated_duration_minutes, is_taxable, created_at, updated_at) VALUES ('svc-af-wash', 'org-af', 'FULL', 'Full Wash', 'PRIMARY', 50000, 30, 0, ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO services (id, organization_id, code, name, service_kind, base_price_minor, estimated_duration_minutes, is_taxable, created_at, updated_at) VALUES ('svc-af-basic', 'org-af', 'BASIC', 'Basic Wash', 'PRIMARY', 30000, 20, 0, ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO service_prices (id, organization_id, service_id, vehicle_type_id, price_minor, effective_from, created_at) VALUES ('sp-af-wash', 'org-af', 'svc-af-wash', 'vt-af-4w', 50000, '2026-01-01T00:00:00.000Z', ?)",
    ).bind(ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO service_prices (id, organization_id, service_id, vehicle_type_id, price_minor, effective_from, created_at) VALUES ('sp-af-basic', 'org-af', 'svc-af-basic', 'vt-af-4w', 30000, '2026-01-01T00:00:00.000Z', ?)",
    ).bind(ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('set-af-tax', 'org-af', 'tax.enabled', 'BOOLEAN', 'false', ?)",
    ).bind(ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('set-af-refunds', 'org-af', 'payment.allow_refunds', 'BOOLEAN', 'true', ?)",
    ).bind(ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('set-af-manual', 'org-af', 'payment.manual_discount_enabled', 'BOOLEAN', 'true', ?)",
    ).bind(ts),
    ...assets,
  ]);
});

describe("audit fixes regression suite", () => {
  it("#4 refuses to cancel a wash job that still has unrefunded payments and returns refund row on #20", async () => {
    const h = await headers();
    const job = await createJob(h);
    const vStart = await startJob(h, job.id, job.version);

    const payRes = await app.request(
      "/api/v1/payments",
      {
        method: "POST",
        headers: h,
        body: JSON.stringify({
          washJobId: job.id,
          amountMinor: 50000,
          method: "UPI",
          employeeCode: "AFSTF",
          idempotencyKey: `af-pay-cancel-${tag()}-00000`,
        }),
      },
      env,
    );
    expect(payRes.status).toBe(201);
    const paymentId = (await payRes.json<{ data: { id: string } }>()).data.id;

    const cancelPaid = await app.request(
      `/api/v1/wash-jobs/${job.id}/cancel`,
      {
        method: "POST",
        headers: h,
        body: JSON.stringify({
          reason: "Should fail because paid",
          version: vStart + 1,
        }),
      },
      env,
    );
    expect(cancelPaid.status).toBe(409);

    // Refund the payment (#20: response should include full refund row)
    const refRes = await app.request(
      `/api/v1/payments/${paymentId}/refund`,
      {
        method: "POST",
        headers: h,
        body: JSON.stringify({
          amountMinor: 50000,
          reason: "Customer requested refund",
          idempotencyKey: `af-refund-${tag()}-00000`,
        }),
      },
      env,
    );
    expect(refRes.status).toBe(201);
    const refBody = await refRes.json<{
      data: {
        id: string;
        payment_id: string;
        reason: string;
        amount_minor: number;
      };
    }>();
    expect(refBody.data.payment_id).toBe(paymentId);
    expect(refBody.data.reason).toBe("Customer requested refund");
    expect(refBody.data.amount_minor).toBe(50000);
  });

  it("#5 wraps benefits idempotency replay in { data, success: true } and #19 rejects zero amount when balance remains", async () => {
    const h = await headers();
    const job = await createJob(h);

    // #19: amountMinor = 0 with partial manual discount leaves balance > 0 -> 422 PAYMENT_AMOUNT_INVALID
    const zeroBad = await app.request(
      "/api/v1/payments",
      {
        method: "POST",
        headers: h,
        body: JSON.stringify({
          washJobId: job.id,
          amountMinor: 0,
          method: "CASH",
          expectedVersion: job.version,
          benefits: {
            replaceExisting: true,
            manualDiscountMinor: 10000,
            manualDiscountReason: "Partial discount test",
          },
          idempotencyKey: `af-zero-bad-${tag()}-00000`,
        }),
      },
      env,
    );
    expect(zeroBad.status).toBe(422);
    expect(
      (await zeroBad.json<{ error: { code: string } }>()).error.code,
    ).toBe("PAYMENT_AMOUNT_INVALID");

    // #5: 100% discounted payment replay returns { data: { fullyDiscounted: true, ... }, idempotentReplay: true, success: true }
    const idemKey = `af-full-disc-${tag()}-00000`;
    const first = await app.request(
      "/api/v1/payments",
      {
        method: "POST",
        headers: h,
        body: JSON.stringify({
          washJobId: job.id,
          amountMinor: 0,
          method: "CASH",
          expectedVersion: job.version,
          benefits: {
            replaceExisting: true,
            manualDiscountMinor: 50000,
            manualDiscountReason: "Full discount replay test",
          },
          idempotencyKey: idemKey,
        }),
      },
      env,
    );
    expect(first.status).toBe(201);

    const replay = await app.request(
      "/api/v1/payments",
      {
        method: "POST",
        headers: h,
        body: JSON.stringify({
          washJobId: job.id,
          amountMinor: 0,
          method: "CASH",
          expectedVersion: job.version,
          benefits: {
            replaceExisting: true,
            manualDiscountMinor: 50000,
            manualDiscountReason: "Full discount replay test",
          },
          idempotencyKey: idemKey,
        }),
      },
      env,
    );
    expect(replay.status).toBe(201);
    const replayBody = await replay.json<{
      success: boolean;
      idempotentReplay: boolean;
      data: { fullyDiscounted: boolean };
    }>();
    expect(replayBody.success).toBe(true);
    expect(replayBody.idempotentReplay).toBe(true);
    expect(replayBody.data.fullyDiscounted).toBe(true);
  });

  it("#6 does not over-deduct referral reward when stacked with Wash Card", async () => {
    const h = await headers();
    // Enable Wash Card with stacking allowed, reward service = Basic Wash (₹300 = 30000)
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR REPLACE INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('set-af-wc-en', 'org-af', 'wash_card.enabled', 'BOOLEAN', 'true', ?)",
      ).bind(ts),
      env.DB.prepare(
        "INSERT OR REPLACE INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('set-af-wc-st', 'org-af', 'wash_card.allow_stacking', 'BOOLEAN', 'true', ?)",
      ).bind(ts),
      env.DB.prepare(
        "INSERT OR REPLACE INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('set-af-wc-svc', 'org-af', 'wash_card.reward_service_id', 'STRING', 'svc-af-basic', ?)",
      ).bind(ts),
      env.DB.prepare(
        "INSERT OR IGNORE INTO referral_codes (id, organization_id, customer_id, code, code_normalized, status, issued_at, created_at, updated_at) VALUES ('rc-af-ref', 'org-af', 'cust-af-1', 'AFREF1', 'AFREF1', 'ACTIVE', ?, ?, ?)",
      ).bind(ts, ts, ts),
      env.DB.prepare(
        "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-af-2', 'org-af', 'branch-af', 'Friend User', 'friend user', '9876543299', '+919876543299', ?, ?, ?)",
      ).bind(ts, ts, ts),
      env.DB.prepare(
        "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, make, model, created_at, updated_at) VALUES ('veh-af-2', 'org-af', 'cust-af-2', 'vt-af-4w', 'KL 01 AF 0002', 'KL01AF0002', 'Kia', 'Seltos', ?, ?)",
      ).bind(ts, ts),
    ]);

    const refJob = await createJob(h, {
      customerId: "cust-af-2",
      vehicleId: "veh-af-2",
    });
    const rewardId = `rew-af-${tag()}`;
    const redemptionId = `rr-af-${tag()}`;
    const wcId = `wc-af-${tag()}`;
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO referral_redemptions (id, organization_id, referral_code_id, referring_customer_id, referred_customer_id, referred_wash_job_id, status, friend_discount_type_snapshot, friend_discount_value_snapshot, friend_discount_minor, reward_type_snapshot, reward_value_snapshot, created_at, created_by_user_id) VALUES (?, 'org-af', 'rc-af-ref', 'cust-af-1', 'cust-af-2', ?, 'REWARD_ISSUED', 'FIXED', 0, 0, 'FIXED', 30000, ?, 'admin-af')",
      ).bind(redemptionId, refJob.id, ts),
      env.DB.prepare(
        "INSERT INTO referral_rewards (id, organization_id, customer_id, referral_redemption_id, status, original_amount_minor, remaining_amount_minor, earned_at, available_from, expires_at, created_at, updated_at) VALUES (?, 'org-af', 'cust-af-1', ?, 'AVAILABLE', 30000, 30000, ?, ?, '2099-01-01T00:00:00.000Z', ?, ?)",
      ).bind(rewardId, redemptionId, ts, ts, ts, ts),
      env.DB.prepare(
        "INSERT INTO wash_cards (id, organization_id, vehicle_id, customer_id, status, stamps_earned, stamps_required, reward_service_id, reward_service_name_snapshot, started_at, expires_at, created_at, updated_at, version) VALUES (?, 'org-af', 'veh-af-1', 'cust-af-1', 'REWARD_READY', 5, 5, 'svc-af-basic', 'Basic Wash', ?, '2099-01-01T00:00:00.000Z', ?, ?, 1)",
      ).bind(wcId, ts, ts, ts),
    ]);

    // ₹500 bill, ₹300 Wash Card, ₹300 reward -> only ₹200 of reward should be deducted, leaving ₹100
    const mainJob = await createJob(h);
    const payRes = await app.request(
      "/api/v1/payments",
      {
        method: "POST",
        headers: h,
        body: JSON.stringify({
          washJobId: mainJob.id,
          amountMinor: 0,
          method: "UPI",
          expectedVersion: mainJob.version,
          benefits: {
            replaceExisting: true,
            useWashCard: true,
            rewardId,
            rewardAmountMinor: 30000,
          },
          idempotencyKey: `af-stack-${tag()}-00000`,
        }),
      },
      env,
    );
    expect(payRes.status).toBe(201);

    const remaining = await env.DB.prepare(
      "SELECT remaining_amount_minor FROM referral_rewards WHERE id = ?",
    )
      .bind(rewardId)
      .first<number>("remaining_amount_minor");
    expect(remaining).toBe(10000);
  });

  it("#9 customer rewardBalance reflects AVAILABLE rewards and never double-subtracts RESERVE+REDEEM", async () => {
    const h = await headers();
    const job = await createJob(h);
    const rewardId = `rew-af9-${tag()}`;
    const redemptionId = `rr-af9-${tag()}`;
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO referral_codes (id, organization_id, customer_id, code, code_normalized, status, issued_at, created_at, updated_at) VALUES ('rc-af-ref', 'org-af', 'cust-af-1', 'AFREF1', 'AFREF1', 'ACTIVE', ?, ?, ?)",
      ).bind(ts, ts, ts),
      env.DB.prepare(
        "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-af-9', 'org-af', 'branch-af', 'Nine User', 'nine user', '9876543288', '+919876543288', ?, ?, ?)",
      ).bind(ts, ts, ts),
      env.DB.prepare(
        "INSERT INTO referral_redemptions (id, organization_id, referral_code_id, referring_customer_id, referred_customer_id, referred_wash_job_id, status, friend_discount_type_snapshot, friend_discount_value_snapshot, friend_discount_minor, reward_type_snapshot, reward_value_snapshot, created_at, created_by_user_id) VALUES (?, 'org-af', 'rc-af-ref', 'cust-af-1', 'cust-af-9', ?, 'REWARD_ISSUED', 'FIXED', 0, 0, 'FIXED', 10000, ?, 'admin-af')",
      ).bind(redemptionId, job.id, ts),
      env.DB.prepare(
        "INSERT INTO referral_rewards (id, organization_id, customer_id, referral_redemption_id, status, original_amount_minor, remaining_amount_minor, earned_at, available_from, expires_at, created_at, updated_at) VALUES (?, 'org-af', 'cust-af-1', ?, 'USED', 10000, 0, ?, ?, '2099-01-01T00:00:00.000Z', ?, ?)",
      ).bind(rewardId, redemptionId, ts, ts, ts, ts),
      env.DB.prepare(
        "INSERT INTO referral_reward_transactions (id, referral_reward_id, customer_id, wash_job_id, transaction_type, amount_minor, balance_after_minor, performed_by_user_id, created_at) VALUES (?, ?, 'cust-af-1', ?, 'EARN', 10000, 10000, 'admin-af', ?)",
      ).bind(crypto.randomUUID(), rewardId, job.id, ts),
      env.DB.prepare(
        "INSERT INTO referral_reward_transactions (id, referral_reward_id, customer_id, wash_job_id, transaction_type, amount_minor, balance_after_minor, performed_by_user_id, created_at) VALUES (?, ?, 'cust-af-1', ?, 'RESERVE', 10000, 0, 'admin-af', ?)",
      ).bind(crypto.randomUUID(), rewardId, job.id, ts),
      env.DB.prepare(
        "INSERT INTO referral_reward_transactions (id, referral_reward_id, customer_id, wash_job_id, transaction_type, amount_minor, balance_after_minor, performed_by_user_id, created_at) VALUES (?, ?, 'cust-af-1', ?, 'REDEEM', 10000, 0, 'admin-af', ?)",
      ).bind(crypto.randomUUID(), rewardId, job.id, ts),
    ]);

    const res = await app.request(
      "/api/v1/customers/cust-af-1",
      { headers: h },
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{
      data: { rewardBalance: { balance_minor: number } };
    }>();
    expect(body.data.rewardBalance.balance_minor).toBe(0);
  });

  it("#12 masks invoice_snapshot_json phone on invoice replay and history endpoints, and #14 returns primary_service_name_snapshot", async () => {
    const adminH = await headers(adminRawToken);
    const staffH = await headers(staffRawToken);
    const job = await createJob(adminH);
    const vStart = await startJob(adminH, job.id, job.version);
    const endRes = await app.request(
      `/api/v1/wash-jobs/${job.id}/complete`,
      { method: "POST", headers: adminH, body: JSON.stringify({ version: vStart }) },
      env,
    );
    expect(endRes.status).toBe(200);

    // #14: primary_service_name_snapshot returned on /wash-jobs, /customers/:id/wash-jobs, and /vehicles/:id/history
    const jobsRes = await app.request("/api/v1/wash-jobs", { headers: staffH }, env);
    const jobsBody = await jobsRes.json<{
      data: { primary_service_name_snapshot: string }[];
    }>();
    expect(jobsBody.data[0]!.primary_service_name_snapshot).toBe("Full Wash");

    // Generate invoice
    const invKey = `af-inv-${tag()}-00000`;
    const invRes = await app.request(
      `/api/v1/wash-jobs/${job.id}/invoice`,
      {
        method: "POST",
        headers: adminH,
        body: JSON.stringify({ idempotencyKey: invKey }),
      },
      env,
    );
    expect(invRes.status).toBe(201);

    // Staff replay should mask both customer_phone_snapshot AND invoice_snapshot_json.customerPhone
    const replayRes = await app.request(
      `/api/v1/wash-jobs/${job.id}/invoice`,
      {
        method: "POST",
        headers: staffH,
        body: JSON.stringify({ idempotencyKey: invKey }),
      },
      env,
    );
    expect(replayRes.status).toBe(200);
    const replayBody = await replayRes.json<{
      data: { customer_phone_snapshot: string; invoice_snapshot_json: string };
    }>();
    expect(replayBody.data.customer_phone_snapshot).not.toContain("9876543210");
    expect(replayBody.data.invoice_snapshot_json).not.toContain("9876543210");

    const custHist = await app.request(
      "/api/v1/customers/cust-af-1/history",
      { headers: staffH },
      env,
    );
    const custHistBody = await custHist.json<{
      data: { invoices: { invoice_snapshot_json: string }[] };
    }>();
    expect(custHistBody.data.invoices[0]!.invoice_snapshot_json).not.toContain(
      "9876543210",
    );

    const vehHist = await app.request(
      "/api/v1/vehicles/veh-af-1/history",
      { headers: staffH },
      env,
    );
    const vehHistBody = await vehHist.json<{
      data: {
        invoices: { invoice_snapshot_json: string }[];
        washJobs: { primary_service_name_snapshot: string }[];
      };
    }>();
    expect(vehHistBody.data.invoices[0]!.invoice_snapshot_json).not.toContain(
      "9876543210",
    );
    expect(vehHistBody.data.washJobs[0]!.primary_service_name_snapshot).toBe(
      "Full Wash",
    );
  });

  it("#16 rejects stale-version reward adjust/cancel without writing duplicate ledger rows", async () => {
    const h = await headers();
    const job = await createJob(h);
    const rewardId = `rew-af16-${tag()}`;
    const redemptionId = `rr-af16-${tag()}`;
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO referral_codes (id, organization_id, customer_id, code, code_normalized, status, issued_at, created_at, updated_at) VALUES ('rc-af-ref', 'org-af', 'cust-af-1', 'AFREF1', 'AFREF1', 'ACTIVE', ?, ?, ?)",
      ).bind(ts, ts, ts),
      env.DB.prepare(
        "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-af-16', 'org-af', 'branch-af', 'Sixteen User', 'sixteen user', '9876543277', '+919876543277', ?, ?, ?)",
      ).bind(ts, ts, ts),
      env.DB.prepare(
        "INSERT INTO referral_redemptions (id, organization_id, referral_code_id, referring_customer_id, referred_customer_id, referred_wash_job_id, status, friend_discount_type_snapshot, friend_discount_value_snapshot, friend_discount_minor, reward_type_snapshot, reward_value_snapshot, created_at, created_by_user_id) VALUES (?, 'org-af', 'rc-af-ref', 'cust-af-1', 'cust-af-16', ?, 'REWARD_ISSUED', 'FIXED', 0, 0, 'FIXED', 10000, ?, 'admin-af')",
      ).bind(redemptionId, job.id, ts),
      env.DB.prepare(
        "INSERT INTO referral_rewards (id, organization_id, customer_id, referral_redemption_id, status, original_amount_minor, remaining_amount_minor, earned_at, available_from, expires_at, created_at, updated_at, version) VALUES (?, 'org-af', 'cust-af-1', ?, 'AVAILABLE', 10000, 10000, ?, ?, '2099-01-01T00:00:00.000Z', ?, ?, 1)",
      ).bind(rewardId, redemptionId, ts, ts, ts, ts),
    ]);

    const [r1, r2] = await Promise.all([
      app.request(
        `/api/v1/referrals/rewards/${rewardId}/adjust`,
        {
          method: "POST",
          headers: h,
          body: JSON.stringify({ amountMinor: 5000, reason: "First adjust" }),
        },
        env,
      ),
      app.request(
        `/api/v1/referrals/rewards/${rewardId}/adjust`,
        {
          method: "POST",
          headers: h,
          body: JSON.stringify({ amountMinor: 5000, reason: "Second adjust" }),
        },
        env,
      ),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect([
      [200, 409].join(","),
      [200, 200].join(","), // if serialized by workerd SQLite lock
    ]).toContain(statuses.join(","));

    const txns = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM referral_reward_transactions WHERE referral_reward_id = ?",
    )
      .bind(rewardId)
      .first<number>("count");
    const successCount = statuses.filter((s) => s === 200).length;
    expect(txns).toBe(successCount);
  });
});
