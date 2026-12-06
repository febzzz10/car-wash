import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";

const rawToken = "atomic-writes-session-token";
const timestamp = "2026-09-01T10:00:00.000Z";

async function headers(): Promise<Record<string, string>> {
  return {
    "content-type": "application/json",
    cookie: `__Host-washpro_session=${rawToken}`,
    origin: "https://washpro.test",
    "x-csrf-token": await createCsrfToken(rawToken, env.CSRF_SECRET),
  };
}

function failingBatchEnv(): Env {
  const db = new Proxy(env.DB, {
    get(target, property, receiver) {
      if (property === "batch")
        return async () => {
          throw new Error("forced batch failure");
        };
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { ...env, DB: db };
}

beforeEach(async () => {
  const tokenHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-atomic', 'Atomic Org', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES ('branch-atomic', 'org-atomic', 'MAIN', 'Main', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('user-atomic-admin', 'org-atomic', 'branch-atomic', 'Atomic Admin', 'atomic-admin', 'atomic-admin', 'unused', 'ADMIN', 'ACTIVE', '[]', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('user-atomic-staff', 'org-atomic', 'branch-atomic', 'Atomic Staff', 'atomic-staff', 'atomic-staff', 'unused', 'STAFF', 'ACTIVE', '[]', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-atomic-admin', 'org-atomic', 'user-atomic-admin', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(tokenHash, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-atomic-staff', 'org-atomic', 'user-atomic-staff', 'unused-hash', 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicle_types (id, organization_id, code, name, created_at, updated_at) VALUES ('type-atomic', 'org-atomic', 'FOUR_WHEELER', 'Four Wheeler', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO customers (id, organization_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('customer-atomic', 'org-atomic', 'Atomic Customer', 'atomic customer', '9000000000', '+919000000000', ?, ?, ?)",
    ).bind(timestamp, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, make, model, created_at, updated_at) VALUES ('vehicle-atomic', 'org-atomic', 'customer-atomic', 'type-atomic', 'KL 09 AB 1234', 'KL09AB1234', 'Tata', 'Nexon', ?, ?)",
    ).bind(timestamp, timestamp),
  ]);
});

describe("atomic account status changes", () => {
  it("does not change status, revoke sessions, or audit when the batch fails", async () => {
    const response = await app.request(
      "/api/v1/users/user-atomic-staff/disable",
      {
        body: JSON.stringify({ version: 1 }),
        headers: await headers(),
        method: "POST",
      },
      failingBatchEnv(),
    );
    expect(response.status).toBe(500);

    const user = await env.DB.prepare(
      "SELECT status, version FROM users WHERE id = 'user-atomic-staff'",
    ).first<{ status: string; version: number }>();
    expect(user).toEqual({ status: "ACTIVE", version: 1 });
    expect(
      await env.DB.prepare(
        "SELECT status FROM user_sessions WHERE id = 'session-atomic-staff'",
      ).first("status"),
    ).toBe("ACTIVE");
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'USER_DISABLED' AND record_id = 'user-atomic-staff'",
      ).first("count"),
    ).toBe(0);
  });

  it("disables the account, revokes sessions, and writes the audit in one batch", async () => {
    const response = await app.request(
      "/api/v1/users/user-atomic-staff/disable",
      {
        body: JSON.stringify({ version: 1 }),
        headers: await headers(),
        method: "POST",
      },
      env,
    );
    expect(response.status).toBe(200);
    expect(
      await env.DB.prepare(
        "SELECT status FROM users WHERE id = 'user-atomic-staff'",
      ).first("status"),
    ).toBe("DISABLED");
    expect(
      await env.DB.prepare(
        "SELECT status FROM user_sessions WHERE id = 'session-atomic-staff'",
      ).first("status"),
    ).toBe("REVOKED");
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'USER_DISABLED' AND record_id = 'user-atomic-staff'",
      ).first("count"),
    ).toBe(1);
  });
});

describe("atomic vehicle updates", () => {
  it("does not update the vehicle or dictionaries when the batch fails", async () => {
    const response = await app.request(
      "/api/v1/vehicles/vehicle-atomic",
      {
        body: JSON.stringify({
          make: "Mahindra",
          model: "XUV700",
          version: 1,
        }),
        headers: await headers(),
        method: "PATCH",
      },
      failingBatchEnv(),
    );
    expect(response.status).toBe(500);

    const vehicle = await env.DB.prepare(
      "SELECT make, model, version FROM vehicles WHERE id = 'vehicle-atomic'",
    ).first<{ make: string; model: string; version: number }>();
    expect(vehicle).toEqual({ make: "Tata", model: "Nexon", version: 1 });
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM vehicle_makes WHERE organization_id = 'org-atomic' AND normalized_name = 'mahindra'",
      ).first("count"),
    ).toBe(0);
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM vehicle_models WHERE organization_id = 'org-atomic' AND normalized_name = 'xuv700'",
      ).first("count"),
    ).toBe(0);
  });

  it("updates the vehicle and both dictionaries together", async () => {
    const response = await app.request(
      "/api/v1/vehicles/vehicle-atomic",
      {
        body: JSON.stringify({
          make: "Mahindra",
          model: "XUV700",
          version: 1,
        }),
        headers: await headers(),
        method: "PATCH",
      },
      env,
    );
    expect(response.status).toBe(200);
    expect(
      await env.DB.prepare(
        "SELECT make, model, version FROM vehicles WHERE id = 'vehicle-atomic'",
      ).first(),
    ).toEqual({ make: "Mahindra", model: "XUV700", version: 2 });
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM vehicle_makes WHERE organization_id = 'org-atomic' AND normalized_name = 'mahindra'",
      ).first("count"),
    ).toBe(1);
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM vehicle_models WHERE organization_id = 'org-atomic' AND normalized_name = 'xuv700'",
      ).first("count"),
    ).toBe(1);
  });
});
