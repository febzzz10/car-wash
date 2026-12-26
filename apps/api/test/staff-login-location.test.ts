import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app";
import { hashPassword } from "../src/security/passwords";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";
import { buildCacheKey } from "../src/services/geocode";

const ORG_ID = "org-login-loc";
const OTHER_ORG_ID = "org-login-loc-other";
const BRANCH_ID = "branch-login-loc";
const OTHER_BRANCH_ID = "branch-login-loc-other";
const STAFF_ID = "staff-login-loc";
const STAFF_2_ID = "staff-login-loc-2";
const OTHER_STAFF_ID = "staff-login-loc-other";
const ADMIN_ID = "admin-login-loc";
const PASSWORD = "StrongLoginPass!234";
const timestamp = "2026-12-26T08:00:00.000Z";

function extractCookie(response: Response): string {
  const header = response.headers.get("set-cookie") ?? "";
  const match = /__Host-washpro_session=([^;]+)/u.exec(header);
  if (!match?.[1]) {
    throw new Error(`Missing session cookie in header: ${header}`);
  }
  return match[1];
}

async function loginAs(identifier: string, password = PASSWORD) {
  const response = await app.request(
    "/api/v1/auth/login",
    {
      body: JSON.stringify({ identifier, password }),
      headers: {
        "content-type": "application/json",
        origin: "https://washpro.test",
      },
      method: "POST",
    },
    env,
  );
  expect(response.status).toBe(200);
  const token = extractCookie(response);
  const body = await response.json<{
    data: {
      csrfToken: string;
      loginLocationPlace: string | null;
      requiresLoginLocation: boolean;
      user: { id: string; role: string };
    };
  }>();
  return { body: body.data, token };
}

beforeEach(async () => {
  const passwordHash = await hashPassword(PASSWORD, env.SESSION_PEPPER);
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM user_sessions WHERE organization_id IN (?, ?)",
    ).bind(ORG_ID, OTHER_ORG_ID),
    env.DB.prepare(
      "DELETE FROM login_attempts WHERE organization_id IN (?, ?)",
    ).bind(ORG_ID, OTHER_ORG_ID),
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES (?, 'WashPro Loc', ?, ?)",
    ).bind(ORG_ID, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES (?, 'Other Org', ?, ?)",
    ).bind(OTHER_ORG_ID, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES (?, ?, 'MAIN', 'Main', ?, ?)",
    ).bind(BRANCH_ID, ORG_ID, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES (?, ?, 'MAIN', 'Other Main', ?, ?)",
    ).bind(OTHER_BRANCH_ID, OTHER_ORG_ID, timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO users (
        id, organization_id, default_branch_id, full_name, username,
        username_normalized, password_hash, role, status,
        permissions_json, employee_code, employee_code_normalized,
        last_login_location_place, last_login_location_at,
        created_at, updated_at
      ) VALUES (?, ?, ?, 'Arun Staff', 'arun.loc', 'arun.loc', ?, 'STAFF', 'ACTIVE', '[]', 'EMP10', 'emp10', 'Old Place', ?, ?, ?)`,
    ).bind(STAFF_ID, ORG_ID, BRANCH_ID, passwordHash, timestamp, timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO users (
        id, organization_id, default_branch_id, full_name, username,
        username_normalized, password_hash, role, status,
        permissions_json, created_at, updated_at
      ) VALUES (?, ?, ?, 'Bala Staff', 'bala.loc', 'bala.loc', ?, 'STAFF', 'ACTIVE', '["customers.read"]', ?, ?)`,
    ).bind(STAFF_2_ID, ORG_ID, BRANCH_ID, passwordHash, timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO users (
        id, organization_id, default_branch_id, full_name, username,
        username_normalized, password_hash, role, status,
        permissions_json, created_at, updated_at
      ) VALUES (?, ?, ?, 'Other Staff', 'other.loc', 'other.loc', ?, 'STAFF', 'ACTIVE', '[]', ?, ?)`,
    ).bind(OTHER_STAFF_ID, OTHER_ORG_ID, OTHER_BRANCH_ID, passwordHash, timestamp, timestamp),
    env.DB.prepare(
      `INSERT OR IGNORE INTO users (
        id, organization_id, default_branch_id, full_name, username,
        username_normalized, password_hash, role, status,
        permissions_json, created_at, updated_at
      ) VALUES (?, ?, ?, 'Admin Loc', 'admin.loc', 'admin.loc', ?, 'ADMIN', 'ACTIVE', NULL, ?, ?)`,
    ).bind(ADMIN_ID, ORG_ID, BRANCH_ID, passwordHash, timestamp, timestamp),
  ]);
});

describe("staff login location capture", () => {
  it("marks new staff sessions as requiring location and clears stale last location", async () => {
    const { body, token } = await loginAs("arun.loc");
    expect(body.requiresLoginLocation).toBe(true);
    expect(body.loginLocationPlace).toBeNull();

    const userRow = await env.DB.prepare(
      "SELECT last_login_location_place, last_login_location_at FROM users WHERE id = ?",
    )
      .bind(STAFF_ID)
      .first<{
        last_login_location_at: string | null;
        last_login_location_place: string | null;
      }>();
    expect(userRow?.last_login_location_place).toBeNull();
    expect(userRow?.last_login_location_at).toBeNull();

    const sessionRes = await app.request(
      "/api/v1/auth/session",
      {
        headers: { cookie: `__Host-washpro_session=${token}` },
        method: "GET",
      },
      env,
    );
    expect(sessionRes.status).toBe(200);
    const sessionBody = await sessionRes.json<{
      data: { loginLocationPlace: string | null; requiresLoginLocation: boolean };
    }>();
    expect(sessionBody.data.requiresLoginLocation).toBe(true);
    expect(sessionBody.data.loginLocationPlace).toBeNull();
  });

  it("does not require location check-in for admin logins", async () => {
    const { body } = await loginAs("admin.loc");
    expect(body.requiresLoginLocation).toBe(false);
    expect(body.loginLocationPlace).toBeNull();

    const sessionRow = await env.DB.prepare(
      "SELECT login_location_status FROM user_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
    )
      .bind(ADMIN_ID)
      .first<{ login_location_status: string }>();
    expect(sessionRow?.login_location_status).toBe("NOT_REQUIRED");
  });

  it("captures login location for staff with zero permissions, writes audit, and keeps it immutable", async () => {
    const cacheKey1 = await buildCacheKey(env, 9.9312, 76.2673);
    const cacheKey2 = await buildCacheKey(env, 10.0, 76.5);
    await env.CACHE.put(cacheKey1, JSON.stringify({ place: "Kochi, Ernakulam" }), {
      expirationTtl: 3600,
    });
    await env.CACHE.put(cacheKey2, JSON.stringify({ place: "Aluva, Ernakulam" }), {
      expirationTtl: 3600,
    });

    const { body: loginBody, token } = await loginAs("arun.loc");
    const csrf = loginBody.csrfToken;

    const locRes = await app.request(
      "/api/v1/auth/session/location",
      {
        body: JSON.stringify({ latitude: 9.9312, longitude: 76.2673 }),
        headers: {
          "content-type": "application/json",
          cookie: `__Host-washpro_session=${token}`,
          origin: "https://washpro.test",
          "x-csrf-token": csrf,
        },
        method: "POST",
      },
      env,
    );
    expect(locRes.status).toBe(200);
    const locBody = await locRes.json<{
      data: {
        loginLocationCapturedAt: string;
        loginLocationPlace: string;
        requiresLoginLocation: boolean;
      };
    }>();
    expect(locBody.data.loginLocationPlace).toBe("Kochi, Ernakulam");
    expect(locBody.data.requiresLoginLocation).toBe(false);
    expect(locBody.data.loginLocationCapturedAt).toBeTruthy();

    // Second submission is idempotent and does NOT overwrite the recorded place.
    const secondRes = await app.request(
      "/api/v1/auth/session/location",
      {
        body: JSON.stringify({ latitude: 10.0, longitude: 76.5 }),
        headers: {
          "content-type": "application/json",
          cookie: `__Host-washpro_session=${token}`,
          origin: "https://washpro.test",
          "x-csrf-token": csrf,
        },
        method: "POST",
      },
      env,
    );
    expect(secondRes.status).toBe(200);
    const secondBody = await secondRes.json<{
      data: { loginLocationPlace: string; requiresLoginLocation: boolean };
    }>();
    expect(secondBody.data.loginLocationPlace).toBe("Kochi, Ernakulam");
    expect(secondBody.data.requiresLoginLocation).toBe(false);

    // Session endpoint reflects captured state.
    const sessionRes = await app.request(
      "/api/v1/auth/session",
      {
        headers: { cookie: `__Host-washpro_session=${token}` },
        method: "GET",
      },
      env,
    );
    const sessionBody = await sessionRes.json<{
      data: { loginLocationPlace: string | null; requiresLoginLocation: boolean };
    }>();
    expect(sessionBody.data.requiresLoginLocation).toBe(false);
    expect(sessionBody.data.loginLocationPlace).toBe("Kochi, Ernakulam");

    // Audit log recorded without raw coordinates.
    const audit = await env.DB.prepare(
      "SELECT action, new_value_json FROM audit_logs WHERE organization_id = ? AND user_id = ? AND action = 'STAFF_LOGIN_LOCATION_CAPTURED'",
    )
      .bind(ORG_ID, STAFF_ID)
      .first<{ action: string; new_value_json: string }>();
    expect(audit).not.toBeNull();
    expect(audit?.new_value_json).toContain("Kochi, Ernakulam");
    expect(audit?.new_value_json).not.toContain("9.9312");
    expect(audit?.new_value_json).not.toContain("76.2673");
  });

  it("enforces auth, CSRF, role, and strict coordinate validation", async () => {
    const anonRes = await app.request(
      "/api/v1/auth/session/location",
      {
        body: JSON.stringify({ latitude: 9.9, longitude: 76.2 }),
        headers: {
          "content-type": "application/json",
          origin: "https://washpro.test",
        },
        method: "POST",
      },
      env,
    );
    expect(anonRes.status).toBe(401);

    const { body: staffLogin, token: staffToken } = await loginAs("arun.loc");
    const noCsrf = await app.request(
      "/api/v1/auth/session/location",
      {
        body: JSON.stringify({ latitude: 9.9, longitude: 76.2 }),
        headers: {
          "content-type": "application/json",
          cookie: `__Host-washpro_session=${staffToken}`,
          origin: "https://washpro.test",
        },
        method: "POST",
      },
      env,
    );
    expect(noCsrf.status).toBe(403);

    const badPayload = await app.request(
      "/api/v1/auth/session/location",
      {
        body: JSON.stringify({
          latitude: 123.45,
          longitude: 76.2,
          place: "Spoofed Place",
        }),
        headers: {
          "content-type": "application/json",
          cookie: `__Host-washpro_session=${staffToken}`,
          origin: "https://washpro.test",
          "x-csrf-token": staffLogin.csrfToken,
        },
        method: "POST",
      },
      env,
    );
    expect(badPayload.status).toBe(422);
    const badText = await badPayload.text();
    expect(badText).not.toContain("123.45");
    expect(badText).not.toContain("Spoofed Place");

    const { body: adminLogin, token: adminToken } = await loginAs("admin.loc");
    const adminCheckIn = await app.request(
      "/api/v1/auth/session/location",
      {
        body: JSON.stringify({ latitude: 9.9, longitude: 76.2 }),
        headers: {
          "content-type": "application/json",
          cookie: `__Host-washpro_session=${adminToken}`,
          origin: "https://washpro.test",
          "x-csrf-token": adminLogin.csrfToken,
        },
        method: "POST",
      },
      env,
    );
    expect(adminCheckIn.status).toBe(403);
  });

  it("exposes login history and locations to admins with filters and org isolation", async () => {
    const cacheKey = await buildCacheKey(env, 9.9312, 76.2673);
    await env.CACHE.put(cacheKey, JSON.stringify({ place: "Kochi, Ernakulam" }), {
      expirationTtl: 3600,
    });

    const staff1 = await loginAs("arun.loc");
    await app.request(
      "/api/v1/auth/session/location",
      {
        body: JSON.stringify({ latitude: 9.9312, longitude: 76.2673 }),
        headers: {
          "content-type": "application/json",
          cookie: `__Host-washpro_session=${staff1.token}`,
          origin: "https://washpro.test",
          "x-csrf-token": staff1.body.csrfToken,
        },
        method: "POST",
      },
      env,
    );
    await loginAs("bala.loc");
    await loginAs("other.loc");

    // Unauthenticated & staff are rejected.
    expect(
      (await app.request("/api/v1/users/login-history", { method: "GET" }, env))
        .status,
    ).toBe(401);
    expect(
      (
        await app.request(
          "/api/v1/users/login-history",
          {
            headers: { cookie: `__Host-washpro_session=${staff1.token}` },
            method: "GET",
          },
          env,
        )
      ).status,
    ).toBe(403);

    const admin = await loginAs("admin.loc");
    const adminCookie = { cookie: `__Host-washpro_session=${admin.token}` };

    // GET /users includes last_login_location_place.
    const usersRes = await app.request(
      "/api/v1/users",
      { headers: adminCookie, method: "GET" },
      env,
    );
    expect(usersRes.status).toBe(200);
    const usersBody = await usersRes.json<{
      data: Array<{ id: string; last_login_location_place: string | null }>;
    }>();
    const arun = usersBody.data.find((u) => u.id === STAFF_ID);
    expect(arun?.last_login_location_place).toBe("Kochi, Ernakulam");

    // GET /users/login-history returns only same-org STAFF sessions by default.
    const historyRes = await app.request(
      "/api/v1/users/login-history",
      { headers: adminCookie, method: "GET" },
      env,
    );
    expect(historyRes.status).toBe(200);
    const historyBody = await historyRes.json<{
      data: Array<{
        full_name: string;
        login_location_place: string | null;
        login_location_status: string;
        user_id: string;
      }>;
    }>();
    expect(historyBody.data.map((r) => r.user_id).sort()).toEqual(
      [STAFF_ID, STAFF_2_ID].sort(),
    );
    const arunSession = historyBody.data.find((r) => r.user_id === STAFF_ID);
    expect(arunSession?.login_location_place).toBe("Kochi, Ernakulam");
    expect(arunSession?.login_location_status).toBe("CAPTURED");
    const balaSession = historyBody.data.find((r) => r.user_id === STAFF_2_ID);
    expect(balaSession?.login_location_status).toBe("PENDING");

    // Filter by userId.
    const filteredRes = await app.request(
      `/api/v1/users/login-history?userId=${STAFF_ID}`,
      { headers: adminCookie, method: "GET" },
      env,
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = await filteredRes.json<{
      data: Array<{ user_id: string }>;
    }>();
    expect(filteredBody.data).toHaveLength(1);
    expect(filteredBody.data[0]?.user_id).toBe(STAFF_ID);

    // Foreign userId -> 404.
    const foreignRes = await app.request(
      `/api/v1/users/login-history?userId=${OTHER_STAFF_ID}`,
      { headers: adminCookie, method: "GET" },
      env,
    );
    expect(foreignRes.status).toBe(404);

    // Invalid date range -> 422.
    const badRange = await app.request(
      "/api/v1/users/login-history?from=2026-12-30&to=2026-12-01",
      { headers: adminCookie, method: "GET" },
      env,
    );
    expect(badRange.status).toBe(422);

    // GET /users/:id/activity includes session login_location_* fields.
    const activityRes = await app.request(
      `/api/v1/users/${STAFF_ID}/activity`,
      { headers: adminCookie, method: "GET" },
      env,
    );
    expect(activityRes.status).toBe(200);
    const activityBody = await activityRes.json<{
      data: {
        sessions: Array<{
          login_location_place: string | null;
          login_location_status: string;
        }>;
      };
    }>();
    expect(activityBody.data.sessions[0]?.login_location_place).toBe(
      "Kochi, Ernakulam",
    );
    expect(activityBody.data.sessions[0]?.login_location_status).toBe("CAPTURED");
  });

  it("returns 429 when login location rate limit is exceeded", async () => {
    const cacheKey = await buildCacheKey(env, 9.9312, 76.2673);
    await env.CACHE.put(cacheKey, JSON.stringify({ place: "Kochi, Ernakulam" }), {
      expirationTtl: 3600,
    });

    let lastStatus = 0;
    for (let i = 0; i < 15; i += 1) {
      const rawToken = `rate-limit-staff-token-${i}`;
      const tokenHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);
      await env.DB.prepare(
        `INSERT INTO user_sessions (
          id, organization_id, user_id, token_hash, status,
          login_location_status, created_at, last_seen_at, expires_at
        ) VALUES (?, ?, ?, ?, 'ACTIVE', 'PENDING', ?, ?, '2099-01-01T00:00:00.000Z')`,
      )
        .bind(`session-rl-staff-${i}`, ORG_ID, STAFF_ID, tokenHash, timestamp, timestamp)
        .run();
      const csrf = await createCsrfToken(rawToken, env.CSRF_SECRET);
      const res = await app.request(
        "/api/v1/auth/session/location",
        {
          body: JSON.stringify({ latitude: 9.9312, longitude: 76.2673 }),
          headers: {
            "content-type": "application/json",
            cookie: `__Host-washpro_session=${rawToken}`,
            origin: "https://washpro.test",
            "x-csrf-token": csrf,
          },
          method: "POST",
        },
        env,
      );
      lastStatus = res.status;
      if (lastStatus === 429) break;
    }
    expect(lastStatus).toBe(429);
  });
});
