import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app";
import { hashSessionToken } from "../src/security/tokens";

const adminRawToken = "vehicle-colours-admin-token";
const noPermRawToken = "vehicle-colours-noperm-token";
const ts = "2026-12-29T10:00:00.000Z";

beforeEach(async () => {
  const [adminHash, noPermHash] = await Promise.all([
    hashSessionToken(adminRawToken, env.SESSION_PEPPER),
    hashSessionToken(noPermRawToken, env.SESSION_PEPPER),
  ]);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-vc-1', 'VC Org 1', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-vc-2', 'VC Org 2', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, full_name, username, username_normalized, password_hash, role, status, created_at, updated_at) VALUES ('user-vc-admin', 'org-vc-1', 'VC Admin', 'vc-admin', 'vc-admin', 'unused', 'ADMIN', 'ACTIVE', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('user-vc-noperm', 'org-vc-1', 'VC Staff', 'vc-noperm', 'vc-noperm', 'unused', 'STAFF', 'ACTIVE', '[]', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('sess-vc-admin', 'org-vc-1', 'user-vc-admin', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(adminHash, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('sess-vc-noperm', 'org-vc-1', 'user-vc-noperm', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(noPermHash, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO customers (id, organization_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-vc-1', 'org-vc-1', 'Cust 1', 'cust 1', '9000000011', '+919000000011', ?, ?, ?)",
    ).bind(ts, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO customers (id, organization_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-vc-2', 'org-vc-2', 'Cust 2', 'cust 2', '9000000022', '+919000000022', ?, ?, ?)",
    ).bind(ts, ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicle_types (id, organization_id, code, name, created_at, updated_at) VALUES ('vt-vc-1', 'org-vc-1', 'FOUR_WHEELER', 'Four Wheeler', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicle_types (id, organization_id, code, name, created_at, updated_at) VALUES ('vt-vc-2', 'org-vc-2', 'FOUR_WHEELER', 'Four Wheeler', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, colour, created_at, updated_at) VALUES ('veh-vc-1', 'org-vc-1', 'cust-vc-1', 'vt-vc-1', 'KL01VC0001', 'KL01VC0001', 'Blue', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, colour, created_at, updated_at) VALUES ('veh-vc-2', 'org-vc-1', 'cust-vc-1', 'vt-vc-1', 'KL01VC0002', 'KL01VC0002', 'blue', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, colour, created_at, updated_at) VALUES ('veh-vc-3', 'org-vc-1', 'cust-vc-1', 'vt-vc-1', 'KL01VC0003', 'KL01VC0003', 'Blazing Blue', ?, ?)",
    ).bind(ts, ts),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, colour, created_at, updated_at) VALUES ('veh-vc-4', 'org-vc-2', 'cust-vc-2', 'vt-vc-2', 'KL02VC0001', 'KL02VC0001', 'Blue Secret Org2', ?, ?)",
    ).bind(ts, ts),
  ]);
});

describe("GET /api/v1/vehicle-colours", () => {
  it("requires authentication", async () => {
    const res = await app.request("/api/v1/vehicle-colours?q=b", {}, env);
    expect(res.status).toBe(401);
  });

  it("requires vehicles.read permission", async () => {
    const res = await app.request(
      "/api/v1/vehicle-colours?q=b",
      { headers: { cookie: `__Host-washpro_session=${noPermRawToken}` } },
      env,
    );
    expect(res.status).toBe(403);
  });

  it("returns empty array for blank query and 422 when too long", async () => {
    const emptyRes = await app.request(
      "/api/v1/vehicle-colours?q=   ",
      { headers: { cookie: `__Host-washpro_session=${adminRawToken}` } },
      env,
    );
    expect(emptyRes.status).toBe(200);
    expect((await emptyRes.json<{ data: unknown[] }>()).data).toEqual([]);

    const longRes = await app.request(
      `/api/v1/vehicle-colours?q=${"b".repeat(81)}`,
      { headers: { cookie: `__Host-washpro_session=${adminRawToken}` } },
      env,
    );
    expect(longRes.status).toBe(422);
  });

  it("deduplicates case-insensitively, ranks exact match first, and isolates by org", async () => {
    const res = await app.request(
      "/api/v1/vehicle-colours?q=blue",
      { headers: { cookie: `__Host-washpro_session=${adminRawToken}` } },
      env,
    );
    expect(res.status).toBe(200);
    const body = await res.json<{ data: { name: string }[] }>();
    expect(body.data.map((r) => r.name)).toEqual(["Blue"]);

    const prefixRes = await app.request(
      "/api/v1/vehicle-colours?q=bl",
      { headers: { cookie: `__Host-washpro_session=${adminRawToken}` } },
      env,
    );
    expect(prefixRes.status).toBe(200);
    const prefixBody = await prefixRes.json<{ data: { name: string }[] }>();
    expect(prefixBody.data.map((r) => r.name)).toEqual(["Blazing Blue", "Blue"]);
  });
});
