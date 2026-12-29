import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app";
import { hashPassword } from "../src/security/passwords";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";

const timestamp = "2026-12-29T00:00:00.000Z";
const adminToken = "prod-fixes-admin-session";
const staffToken = "prod-fixes-staff-session";

async function headersFor(
  token = adminToken,
): Promise<Record<string, string>> {
  return {
    "content-type": "application/json",
    cookie: `__Host-washpro_session=${token}`,
    origin: "https://washpro.test",
    "x-csrf-token": await createCsrfToken(token, env.CSRF_SECRET),
  };
}

beforeEach(async () => {
  const adminHash = await hashSessionToken(adminToken, env.SESSION_PEPPER);
  const staffHash = await hashSessionToken(staffToken, env.SESSION_PEPPER);
  const passwordHash = await hashPassword("OldPass!2345", env.SESSION_PEPPER);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-pf', 'PF Org', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-pf-other', 'PF Other Org', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES ('branch-pf', 'org-pf', 'MAIN', 'Main', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES ('branch-pf-other', 'org-pf-other', 'MAIN', 'Main', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO users (
        id, organization_id, default_branch_id, full_name, username, username_normalized,
        email, email_normalized, employee_code, employee_code_normalized,
        password_hash, role, status, permissions_json, created_at, updated_at
      ) VALUES ('admin-pf', 'org-pf', 'branch-pf', 'PF Admin', 'pf-admin', 'pf-admin',
        'pf-admin@example.com', 'pf-admin@example.com', 'ADM1', 'adm1',
        ?, 'ADMIN', 'ACTIVE', '[]', ?, ?)`,
    ).bind(passwordHash, timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO users (
        id, organization_id, default_branch_id, full_name, username, username_normalized,
        email, email_normalized, employee_code, employee_code_normalized,
        password_hash, role, status, permissions_json, created_at, updated_at
      ) VALUES ('staff-pf', 'org-pf', 'branch-pf', 'PF Staff', 'pf-staff', 'pf-staff',
        'pf-staff@example.com', 'pf-staff@example.com', 'STF1', 'stf1',
        ?, 'STAFF', 'ACTIVE', '["wash_jobs.create"]', ?, ?)`,
    ).bind(passwordHash, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('sess-pf-admin', 'org-pf', 'admin-pf', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(adminHash, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('sess-pf-staff', 'org-pf', 'staff-pf', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(staffHash, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicle_types (id, organization_id, code, name, created_at, updated_at) VALUES ('vt-pf-car', 'org-pf', 'FOUR_WHEELER', 'Four Wheeler', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-pf-1', 'org-pf', 'branch-pf', 'Cust One', 'cust one', '9800000001', '+919800000001', ?, ?, ?)",
    ).bind(timestamp, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-pf-2', 'org-pf', 'branch-pf', 'Cust Two', 'cust two', '9800000002', '+919800000002', ?, ?, ?)",
    ).bind(timestamp, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-pf-other', 'org-pf-other', 'branch-pf-other', 'Other Org Cust', 'other org cust', '9800000003', '+919800000003', ?, ?, ?)",
    ).bind(timestamp, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, make, model, created_at, updated_at) VALUES ('veh-pf-1', 'org-pf', 'cust-pf-1', 'vt-pf-car', 'KL 01 PF 0001', 'KL01PF0001', 'Toyota', 'Etios', ?, ?)",
    ).bind(timestamp, timestamp),
  ]);
});

describe("BUG-03: PATCH /api/v1/vehicles/:id validation, org check, and audit action", () => {
  it("rejects cross-org customerId with 404", async () => {
    const res = await app.request(
      "/api/v1/vehicles/veh-pf-1",
      {
        body: JSON.stringify({ customerId: "cust-pf-other", version: 1 }),
        headers: await headersFor(),
        method: "PATCH",
      },
      env,
    );
    expect(res.status).toBe(404);
  });

  it("rejects invalid registration numbers with 422", async () => {
    const res = await app.request(
      "/api/v1/vehicles/veh-pf-1",
      {
        body: JSON.stringify({ registrationNumber: "!!!", version: 1 }),
        headers: await headersFor(),
        method: "PATCH",
      },
      env,
    );
    expect(res.status).toBe(422);
  });

  it("audits normal edits as VEHICLE_UPDATED and ownership transfers as VEHICLE_OWNERSHIP_CHANGED", async () => {
    const headers = await headersFor();
    const editRes = await app.request(
      "/api/v1/vehicles/veh-pf-1",
      {
        body: JSON.stringify({ colour: "Silver", version: 1 }),
        headers,
        method: "PATCH",
      },
      env,
    );
    expect(editRes.status).toBe(200);
    const editAudit = await env.DB.prepare(
      "SELECT action FROM audit_logs WHERE record_id = 'veh-pf-1' ORDER BY created_at DESC LIMIT 1",
    ).first<{ action: string }>();
    expect(editAudit?.action).toBe("VEHICLE_UPDATED");

    const transferRes = await app.request(
      "/api/v1/vehicles/veh-pf-1",
      {
        body: JSON.stringify({ customerId: "cust-pf-2", version: 2 }),
        headers,
        method: "PATCH",
      },
      env,
    );
    expect(transferRes.status).toBe(200);
    const transferAudit = await env.DB.prepare(
      "SELECT action FROM audit_logs WHERE record_id = 'veh-pf-1' ORDER BY created_at DESC LIMIT 1",
    ).first<{ action: string }>();
    expect(transferAudit?.action).toBe("VEHICLE_OWNERSHIP_CHANGED");
  });
});

describe("BUG-05: users PATCH UNIQUE mapping & atomic reset-password", () => {
  it("returns 409 on duplicate email or employeeCode in PATCH /users/:id", async () => {
    const headers = await headersFor();
    const dupEmail = await app.request(
      "/api/v1/users/staff-pf",
      {
        body: JSON.stringify({ email: "pf-admin@example.com", version: 1 }),
        headers,
        method: "PATCH",
      },
      env,
    );
    expect(dupEmail.status).toBe(409);

    const dupCode = await app.request(
      "/api/v1/users/staff-pf",
      {
        body: JSON.stringify({ employeeCode: "ADM1", version: 1 }),
        headers,
        method: "PATCH",
      },
      env,
    );
    expect(dupCode.status).toBe(409);
  });

  it("atomically resets password, revokes active sessions, logs audit, and returns 404 for unknown user", async () => {
    const headers = await headersFor();
    const missing = await app.request(
      "/api/v1/users/does-not-exist/reset-password",
      {
        body: JSON.stringify({ temporaryPassword: "NewStrong!2345" }),
        headers,
        method: "POST",
      },
      env,
    );
    expect(missing.status).toBe(404);

    const res = await app.request(
      "/api/v1/users/staff-pf/reset-password",
      {
        body: JSON.stringify({ temporaryPassword: "NewStrong!2345" }),
        headers,
        method: "POST",
      },
      env,
    );
    expect(res.status).toBe(204);

    const session = await env.DB.prepare(
      "SELECT status, revoked_reason FROM user_sessions WHERE id = 'sess-pf-staff'",
    ).first<{ revoked_reason: string; status: string }>();
    expect(session?.status).toBe("REVOKED");
    expect(session?.revoked_reason).toBe("ADMIN_PASSWORD_RESET");

    const audit = await env.DB.prepare(
      "SELECT action FROM audit_logs WHERE record_id = 'staff-pf' AND action = 'PASSWORD_RESET'",
    ).first<{ action: string }>();
    expect(audit?.action).toBe("PASSWORD_RESET");
  });
});

describe("BUG-06: services and coupons PATCH UNIQUE mapping", () => {
  it("returns 409 when updating a service code to an existing code", async () => {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO services (id, organization_id, code, name, service_kind, base_price_minor, created_at, updated_at) VALUES ('svc-pf-1', 'org-pf', 'WASH1', 'Wash 1', 'PRIMARY', 10000, ?, ?)",
      ).bind(timestamp, timestamp),
      env.DB.prepare(
        "INSERT OR IGNORE INTO services (id, organization_id, code, name, service_kind, base_price_minor, created_at, updated_at) VALUES ('svc-pf-2', 'org-pf', 'WASH2', 'Wash 2', 'PRIMARY', 15000, ?, ?)",
      ).bind(timestamp, timestamp),
    ]);

    const res = await app.request(
      "/api/v1/services/svc-pf-2",
      {
        body: JSON.stringify({ code: "wash1", version: 1 }),
        headers: await headersFor(),
        method: "PATCH",
      },
      env,
    );
    expect(res.status).toBe(409);
  });

  it("returns 409 when updating a coupon code to an existing code", async () => {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO coupons (id, organization_id, code, code_normalized, discount_type, discount_value, start_at, expires_at, created_by_user_id, created_at, updated_at) VALUES ('cpn-pf-1', 'org-pf', 'SAVE10', 'SAVE10', 'FIXED', 1000, '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'admin-pf', ?, ?)",
      ).bind(timestamp, timestamp),
      env.DB.prepare(
        "INSERT OR IGNORE INTO coupons (id, organization_id, code, code_normalized, discount_type, discount_value, start_at, expires_at, created_by_user_id, created_at, updated_at) VALUES ('cpn-pf-2', 'org-pf', 'SAVE20', 'SAVE20', 'FIXED', 2000, '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'admin-pf', ?, ?)",
      ).bind(timestamp, timestamp),
    ]);

    const res = await app.request(
      "/api/v1/coupons/cpn-pf-2",
      {
        body: JSON.stringify({ code: "save10", version: 1 }),
        headers: await headersFor(),
        method: "PATCH",
      },
      env,
    );
    expect(res.status).toBe(409);
  });
});

describe("BUG-07: POST /api/v1/wash-jobs sequence collision retry and 409", () => {
  async function seedJobPrerequisites(suffix: string) {
    const photoId = `asset-pf-seq-${suffix}`;
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, make, model, created_at, updated_at) VALUES ('veh-pf-seq', 'org-pf', 'cust-pf-1', 'vt-pf-car', 'KL 01 PF 9999', 'KL01PF9999', 'Toyota', 'Glanza', ?, ?)",
      ).bind(timestamp, timestamp),
      env.DB.prepare(
        "INSERT OR IGNORE INTO services (id, organization_id, code, name, service_kind, base_price_minor, created_at, updated_at) VALUES ('svc-pf-seq', 'org-pf', 'SEQWASH', 'Seq Wash', 'PRIMARY', 20000, ?, ?)",
      ).bind(timestamp, timestamp),
      env.DB.prepare(
        "INSERT OR IGNORE INTO service_prices (id, organization_id, service_id, vehicle_type_id, price_minor, is_active, effective_from, created_at) VALUES ('sp-pf-seq', 'org-pf', 'svc-pf-seq', 'vt-pf-car', 20000, 1, ?, ?)",
      ).bind(timestamp, timestamp),
      env.DB.prepare(
        `INSERT OR IGNORE INTO file_assets (
          id, organization_id, branch_id, bucket_name, object_key, original_filename,
          mime_type, size_bytes, asset_type, access_level, upload_status,
          uploaded_by_user_id, metadata_json, created_at, ready_at
        ) VALUES (?, 'org-pf', 'branch-pf', 'UPLOADS', ?, 'cam.jpg', 'image/jpeg', 100,
          'VEHICLE_LIVE_PHOTO', 'PRIVATE', 'READY', 'admin-pf',
          '{"captureSource":"CAMERA","capturedAt":"2026-12-29T00:00:00.000Z","width":640,"height":480}', ?, ?)`,
      ).bind(photoId, `org-pf/seq/${suffix}.jpg`, timestamp, timestamp),
    ]);
    return photoId;
  }

  function insertOccupiedJob(id: string, jobReference: string) {
    return env.DB.prepare(
      `INSERT OR IGNORE INTO wash_jobs (
        id, organization_id, branch_id, job_reference, customer_id, vehicle_id,
        assigned_user_id, customer_name_snapshot, customer_phone_snapshot,
        vehicle_registration_snapshot, vehicle_type_name_snapshot, status,
        created_by_user_id, created_at, updated_at
      ) VALUES (?, 'org-pf', 'branch-pf', ?, 'cust-pf-1', 'veh-pf-seq',
        'staff-pf', 'Cust One', '9800000001', 'KL 01 PF 9999', 'Four Wheeler',
        'WAITING', 'admin-pf', ?, ?)`,
    ).bind(id, jobReference, timestamp, timestamp);
  }

  it("retries past a single occupied job_reference and succeeds with the next slot", async () => {
    const year = new Date().getUTCFullYear();
    const photoId = await seedJobPrerequisites("retry");
    await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM number_sequences WHERE organization_id = 'org-pf' AND branch_id = 'branch-pf' AND sequence_type = 'WASH_JOB'",
      ),
      insertOccupiedJob("wj-pf-occ-1", `WJ-${year}-000001`),
    ]);

    const res = await app.request(
      "/api/v1/wash-jobs",
      {
        body: JSON.stringify({
          assignedUserId: "staff-pf",
          customerId: "cust-pf-1",
          idempotencyKey: "pf-seq-retry-key-0001",
          initialStatus: "WAITING",
          location: {
            capturedAt: timestamp,
            place: "Kochi, Kerala",
          },
          photoAssetId: photoId,
          primaryServiceId: "svc-pf-seq",
          vehicleId: "veh-pf-seq",
        }),
        headers: await headersFor(),
        method: "POST",
      },
      env,
    );
    expect(res.status).toBe(201);
    const body = await res.json<{ data: { job_reference: string } }>();
    expect(body.data.job_reference).toBe(`WJ-${year}-000002`);
  });

  it("returns 409 RESOURCE_CONFLICT when all 3 retry slots are occupied", async () => {
    const year = new Date().getUTCFullYear();
    const photoId = await seedJobPrerequisites("exhaust");
    await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM number_sequences WHERE organization_id = 'org-pf' AND branch_id = 'branch-pf' AND sequence_type = 'WASH_JOB'",
      ),
      insertOccupiedJob("wj-pf-ex-1", `WJ-${year}-000001`),
      insertOccupiedJob("wj-pf-ex-2", `WJ-${year}-000002`),
      insertOccupiedJob("wj-pf-ex-3", `WJ-${year}-000003`),
    ]);

    const res = await app.request(
      "/api/v1/wash-jobs",
      {
        body: JSON.stringify({
          assignedUserId: "staff-pf",
          customerId: "cust-pf-1",
          idempotencyKey: "pf-seq-exhaust-key-0002",
          initialStatus: "WAITING",
          location: {
            capturedAt: timestamp,
            place: "Kochi, Kerala",
          },
          photoAssetId: photoId,
          primaryServiceId: "svc-pf-seq",
          vehicleId: "veh-pf-seq",
        }),
        headers: await headersFor(),
        method: "POST",
      },
      env,
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: { code: "RESOURCE_CONFLICT" },
    });
  });
});
