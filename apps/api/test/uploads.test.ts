import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";

const rawToken = "upload-test-session-token";
const noPermitToken = "upload-nopermit-session-token";
const photoStaffToken = "upload-photo-staff-session-token";
const managerToken = "upload-manager-session-token";
const timestamp = "2026-07-23T12:00:00.000Z";

beforeEach(async () => {
  const tokenHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);
  const noPermitHash = await hashSessionToken(
    noPermitToken,
    env.SESSION_PEPPER,
  );
  const photoStaffHash = await hashSessionToken(
    photoStaffToken,
    env.SESSION_PEPPER,
  );
  const managerHash = await hashSessionToken(managerToken, env.SESSION_PEPPER);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-upload', 'Upload Test', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES ('branch-upload', 'org-upload', 'MAIN', 'Main', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, created_at, updated_at) VALUES ('user-upload', 'org-upload', 'branch-upload', 'Upload User', 'upload', 'upload', 'unused', 'ADMIN', 'ACTIVE', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('user-upload-nopermit', 'org-upload', 'branch-upload', 'No Permit', 'upload-nopermit', 'upload-nopermit', 'unused', 'STAFF', 'ACTIVE', '[]', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('user-upload-photo', 'org-upload', 'branch-upload', 'Photo Staff', 'upload-photo', 'upload-photo', 'unused', 'STAFF', 'ACTIVE', '[\"wash_jobs.create\"]', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('user-upload-manager', 'org-upload', 'branch-upload', 'Settings Manager', 'upload-manager', 'upload-manager', 'unused', 'STAFF', 'ACTIVE', '[\"settings.manage\"]', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-upload', 'org-upload', 'user-upload', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(tokenHash, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-upload-nopermit', 'org-upload', 'user-upload-nopermit', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(noPermitHash, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-upload-photo', 'org-upload', 'user-upload-photo', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(photoStaffHash, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-upload-manager', 'org-upload', 'user-upload-manager', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(managerHash, timestamp, timestamp),
  ]);
});

async function mutationHeaders(): Promise<Record<string, string>> {
  return headersFor(rawToken);
}

async function headersFor(token: string): Promise<Record<string, string>> {
  return {
    cookie: `__Host-washpro_session=${token}`,
    origin: "https://washpro.test",
    "x-csrf-token": await createCsrfToken(token, env.CSRF_SECRET),
  };
}

async function insertAsset(input: {
  readonly id: string;
  readonly objectKey: string;
  readonly ownerId: string;
  readonly type: string;
}): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO file_assets (id, organization_id, branch_id, bucket_name, object_key, original_filename, mime_type, size_bytes, asset_type, access_level, upload_status, uploaded_by_user_id, created_at, ready_at) VALUES (?, 'org-upload', 'branch-upload', 'UPLOADS', ?, 'file.jpg', 'image/jpeg', 4, ?, 'PRIVATE', 'READY', ?, ?, ?)",
  )
    .bind(
      input.id,
      input.objectKey,
      input.type,
      input.ownerId,
      timestamp,
      timestamp,
    )
    .run();
}

describe("private live-photo uploads", () => {
  it("requires a fresh camera challenge and stores only private validated objects", async () => {
    const headers = await mutationHeaders();
    const challengeResponse = await app.request(
      "/api/v1/uploads/photo-challenge",
      { headers, method: "POST" },
      env,
    );
    expect(challengeResponse.status).toBe(201);
    const { data: challenge } = await challengeResponse.json<{
      data: { expiresAt: string; nonce: string };
    }>();

    const galleryForm = new FormData();
    galleryForm.set("captureNonce", challenge.nonce);
    galleryForm.set("captureSource", "UPLOAD");
    galleryForm.set("capturedAt", new Date().toISOString());
    galleryForm.set("height", "480");
    galleryForm.set("width", "640");
    galleryForm.set(
      "file",
      new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "vehicle.jpg", {
        type: "image/jpeg",
      }),
    );
    const gallery = await app.request(
      "/api/v1/uploads/photo",
      { body: galleryForm, headers, method: "POST" },
      env,
    );
    expect(gallery.status).toBe(422);
    expect(await gallery.json()).toMatchObject({
      error: { code: "CAMERA_CAPTURE_REQUIRED" },
    });

    const forgedForm = new FormData();
    forgedForm.set("captureNonce", challenge.nonce);
    forgedForm.set("captureSource", "CAMERA");
    forgedForm.set("capturedAt", new Date().toISOString());
    forgedForm.set("height", "480");
    forgedForm.set("width", "640");
    forgedForm.set(
      "file",
      new File([new TextEncoder().encode("not-an-image")], "vehicle.jpg", {
        type: "image/jpeg",
      }),
    );
    const forged = await app.request(
      "/api/v1/uploads/photo",
      { body: forgedForm, headers, method: "POST" },
      env,
    );
    expect(forged.status).toBe(415);
    expect(await forged.json()).toMatchObject({
      error: { code: "UPLOAD_INVALID_TYPE" },
    });

    const validForm = new FormData();
    validForm.set("captureNonce", challenge.nonce);
    validForm.set("captureSource", "CAMERA");
    validForm.set("capturedAt", new Date().toISOString());
    validForm.set("height", "480");
    validForm.set("width", "640");
    validForm.set(
      "file",
      new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "vehicle.jpg", {
        type: "image/jpeg",
      }),
    );
    const uploaded = await app.request(
      "/api/v1/uploads/photo",
      { body: validForm, headers, method: "POST" },
      env,
    );
    expect(uploaded.status).toBe(201);
    const body = await uploaded.json<{
      data: { accessLevel: string; id: string; objectKey: string };
    }>();
    expect(body.data.accessLevel).toBe("PRIVATE");
    expect(await env.UPLOADS.get(body.data.objectKey)).not.toBeNull();

    const asset = await env.DB.prepare(
      "SELECT access_level, asset_type, upload_status FROM file_assets WHERE id = ?",
    )
      .bind(body.data.id)
      .first();
    expect(asset).toEqual({
      access_level: "PRIVATE",
      asset_type: "VEHICLE_LIVE_PHOTO",
      upload_status: "READY",
    });

    const directAccess = await app.request(
      `/api/v1/uploads/${body.data.id}`,
      { headers: { cookie: headers.cookie ?? "" } },
      env,
    );
    expect(directAccess.status).toBe(404);
  });
});

describe("upload authorization", () => {
  it("requires the owning upload permission before deleting an unlinked asset", async () => {
    await insertAsset({
      id: "asset-delete-nopermit",
      objectKey: "org-upload/branch-upload/vehicle-photos/2026/no-permit.jpg",
      ownerId: "user-upload-nopermit",
      type: "VEHICLE_LIVE_PHOTO",
    });

    const denied = await app.request(
      "/api/v1/uploads/asset-delete-nopermit",
      { headers: await headersFor(noPermitToken), method: "DELETE" },
      env,
    );
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: { code: "AUTH_PERMISSION_DENIED" },
    });
    expect(
      await env.DB.prepare(
        "SELECT upload_status FROM file_assets WHERE id = 'asset-delete-nopermit'",
      ).first("upload_status"),
    ).toBe("READY");

    await insertAsset({
      id: "asset-delete-photo",
      objectKey: "org-upload/branch-upload/vehicle-photos/2026/photo.jpg",
      ownerId: "user-upload-photo",
      type: "VEHICLE_LIVE_PHOTO",
    });
    const allowed = await app.request(
      "/api/v1/uploads/asset-delete-photo",
      { headers: await headersFor(photoStaffToken), method: "DELETE" },
      env,
    );
    expect(allowed.status).toBe(204);
    expect(
      await env.DB.prepare(
        "SELECT upload_status FROM file_assets WHERE id = 'asset-delete-photo'",
      ).first("upload_status"),
    ).toBe("DELETED");
  });

  it("keeps business logo uploads restricted to administrators", async () => {
    const form = new FormData();
    form.set(
      "file",
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "logo.png", {
        type: "image/png",
      }),
    );
    const response = await app.request(
      "/api/v1/uploads/business-logo",
      { body: form, headers: await headersFor(managerToken), method: "POST" },
      env,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "AUTH_PERMISSION_DENIED" },
    });
  });

  it("blocks deleting a business logo referenced in business_settings", async () => {
    await insertAsset({
      id: "asset-active-logo",
      objectKey: "org-upload/branch-upload/business-assets/active-logo.png",
      ownerId: "user-upload",
      type: "BUSINESS_LOGO",
    });
    await env.DB.prepare(
      "INSERT INTO business_settings (id, organization_id, branch_id, setting_key, value_type, value_text, updated_by_user_id, updated_at) VALUES ('setting-logo-1', 'org-upload', 'branch-upload', 'business.logo_asset_id', 'STRING', 'asset-active-logo', 'user-upload', ?)",
    )
      .bind(timestamp)
      .run();

    const response = await app.request(
      "/api/v1/uploads/asset-active-logo",
      { headers: await mutationHeaders(), method: "DELETE" },
      env,
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "RESOURCE_CONFLICT" },
    });
  });

  it("deletes unlinked INVOICE_PDF assets from the INVOICES R2 bucket", async () => {
    const key = "org-upload/branch-upload/invoices/unlinked.pdf";
    await env.INVOICES.put(key, new TextEncoder().encode("%PDF-1.4"));
    await env.DB.prepare(
      "INSERT INTO file_assets (id, organization_id, branch_id, bucket_name, object_key, original_filename, mime_type, size_bytes, asset_type, access_level, upload_status, uploaded_by_user_id, created_at, ready_at) VALUES ('asset-invoice-pdf', 'org-upload', 'branch-upload', 'INVOICES', ?, 'inv.pdf', 'application/pdf', 8, 'INVOICE_PDF', 'PRIVATE', 'READY', 'user-upload', ?, ?)",
    )
      .bind(key, timestamp, timestamp)
      .run();

    const response = await app.request(
      "/api/v1/uploads/asset-invoice-pdf",
      { headers: await mutationHeaders(), method: "DELETE" },
      env,
    );
    expect(response.status).toBe(204);
    expect(await env.INVOICES.get(key)).toBeNull();
    expect(
      await env.DB.prepare(
        "SELECT upload_status FROM file_assets WHERE id = 'asset-invoice-pdf'",
      ).first("upload_status"),
    ).toBe("DELETED");
  });
});
