import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";
import { runScheduledMaintenance } from "../src/services/maintenance";

const rawToken = "settings-maintenance-session-token";
const now = "2026-07-23T14:00:00.000Z";

beforeEach(async () => {
  const tokenHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-settings', 'Settings Test', ?, ?)",
    ).bind(now, now),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES ('branch-settings', 'org-settings', 'MAIN', 'Main', ?, ?)",
    ).bind(now, now),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('admin-settings', 'org-settings', 'branch-settings', 'Settings Admin', 'settings-admin', 'settings-admin', 'unused', 'ADMIN', 'ACTIVE', '[]', ?, ?)",
    ).bind(now, now),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-settings', 'org-settings', 'admin-settings', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(tokenHash, now, now),
  ]);
});

async function mutationHeaders(): Promise<Record<string, string>> {
  return {
    "content-type": "application/json",
    cookie: `__Host-washpro_session=${rawToken}`,
    origin: "https://washpro.test",
    "x-csrf-token": await createCsrfToken(rawToken, env.CSRF_SECRET),
  };
}

describe("settings and scheduled retention", () => {
  it("persists typed retention settings, audits them, and applies the configured login retention", async () => {
    const response = await app.request(
      "/api/v1/settings/security",
      {
        body: JSON.stringify({
          settings: {
            "privacy.location_retention_days": 30,
            "privacy.login_attempt_retention_days": 1,
            "privacy.photo_retention_days": 30,
            "privacy.temporary_file_retention_days": 7,
            "security.session_timeout_minutes": 120,
          },
        }),
        headers: await mutationHeaders(),
        method: "PATCH",
      },
      env,
    );
    expect(response.status).toBe(200);
    expect(
      await env.DB.prepare(
        "SELECT value_text FROM business_settings WHERE organization_id = 'org-settings' AND setting_key = 'privacy.login_attempt_retention_days'",
      ).first("value_text"),
    ).toBe("1");
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM audit_logs WHERE organization_id = 'org-settings' AND action = 'BUSINESS_SETTINGS_UPDATED'",
      ).first("count"),
    ).toBe(1);

    await env.DB.prepare(
      "INSERT INTO login_attempts (id, organization_id, attempted_identifier, success, attempted_at) VALUES ('old-login-attempt', 'org-settings', 'old-user', 0, '2026-07-20T00:00:00.000Z')",
    ).run();
    await runScheduledMaintenance(env as unknown as Env, new Date(now));
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM login_attempts WHERE id = 'old-login-attempt'",
      ).first("count"),
    ).toBe(0);
  });

  it("deletes expired photos even when more than 500 newer photos exist", async () => {
    await env.DB.prepare(
      "INSERT INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('photo-ret-30', 'org-settings', 'privacy.photo_retention_days', 'INTEGER', '30', ?)",
    )
      .bind(now)
      .run();

    // Insert 1 expired photo (60 days old)
    await env.DB.prepare(
      "INSERT INTO file_assets (id, organization_id, branch_id, bucket_name, object_key, mime_type, size_bytes, asset_type, access_level, upload_status, uploaded_by_user_id, created_at, ready_at) VALUES ('expired-photo-1', 'org-settings', 'branch-settings', 'UPLOADS', 'org-settings/expired-1.jpg', 'image/jpeg', 4, 'VEHICLE_LIVE_PHOTO', 'PRIVATE', 'READY', 'admin-settings', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z')",
    ).run();

    // Insert 505 newer photos (2 days old) in batches
    const recentInserts = Array.from({ length: 505 }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO file_assets (id, organization_id, branch_id, bucket_name, object_key, mime_type, size_bytes, asset_type, access_level, upload_status, uploaded_by_user_id, created_at, ready_at) VALUES (?, 'org-settings', 'branch-settings', 'UPLOADS', ?, 'image/jpeg', 4, 'VEHICLE_LIVE_PHOTO', 'PRIVATE', 'READY', 'admin-settings', '2026-07-21T00:00:00.000Z', '2026-07-21T00:00:00.000Z')",
      ).bind(`recent-photo-${i}`, `org-settings/recent-${i}.jpg`),
    );
    for (let i = 0; i < recentInserts.length; i += 100) {
      await env.DB.batch(recentInserts.slice(i, i + 100));
    }

    await runScheduledMaintenance(env as unknown as Env, new Date(now));

    const expiredStatus = await env.DB.prepare(
      "SELECT upload_status FROM file_assets WHERE id = 'expired-photo-1'",
    ).first<string>("upload_status");
    expect(expiredStatus).toBe("DELETED");
    const recentCount = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM file_assets WHERE id LIKE 'recent-photo-%' AND upload_status = 'READY'",
    ).first<number>("count");
    expect(recentCount).toBe(505);
  });
});
