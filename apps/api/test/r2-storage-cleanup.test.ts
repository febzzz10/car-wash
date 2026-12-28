import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { app } from "../src/app";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";
import { GmailError, type InvoiceEmailInput } from "../src/services/gmail";
import {
  sendInvoiceEmailForInvoice,
  type InvoiceEmailDeps,
} from "../src/services/invoice-email";
import type { InvoicePdfSnapshot } from "../src/services/invoice-pdf";
import {
  R2_CLEANUP_TARGET_BYTES,
  R2_CLEANUP_TRIGGER_BYTES,
  R2_FREE_TIER_BYTES,
  enforceR2StorageBudget,
  getR2StorageSummary,
} from "../src/services/r2-storage";
import type { AuthContext } from "../src/types";

const adminRawToken = "r2-storage-admin-session";
const staffRawToken = "r2-storage-staff-session";
const nowIso = "2026-12-28T12:00:00.000Z";
const nowDate = new Date(nowIso);

const oldIso = (daysAgo: number): string =>
  new Date(nowDate.getTime() - daysAgo * 86_400_000).toISOString();

const adminAuth: AuthContext = {
  branchId: "branch-r2",
  organizationId: "org-r2",
  permissions: ["settings.manage", "invoices.send", "invoices.generate"],
  role: "ADMIN",
  sessionId: "session-r2-admin",
  userId: "admin-r2",
  userName: "R2 Admin",
};

function makeSnapshot(invoiceNumber: string): InvoicePdfSnapshot {
  return {
    balanceMinor: 0,
    businessAddress: "123 Main St",
    businessContact: "9999999999",
    businessName: "WashPro Studio",
    currencyCode: "INR",
    customerName: "Test Customer",
    customerPhone: "9876543210",
    discountMinor: 0,
    footer: "Thank you!",
    invoiceNumber,
    issuedAt: oldIso(30),
    items: [
      {
        name: "Foam Wash",
        quantity: 1,
        totalMinor: 50000,
        unitPriceMinor: 50000,
      },
    ],
    paidMinor: 50000,
    paymentMethods: ["CASH"],
    paymentStatus: "PAID",
    referralCode: null,
    staffName: "Staff One",
    subtotalMinor: 50000,
    taxMinor: 0,
    taxRegistration: null,
    thankYouMessage: "See you again!",
    terms: "Computer-generated invoice.",
    timezone: "Asia/Kolkata",
    totalMinor: 50000,
    vehicle: "KL01AB1234 - Four Wheeler",
    washCompletedAt: oldIso(30),
    washDurationSeconds: 1800,
    washStartedAt: oldIso(30),
  };
}

function makeEmailDeps(): {
  build: ReturnType<typeof vi.fn<InvoiceEmailDeps["buildInvoiceEmail"]>>;
  deps: InvoiceEmailDeps;
  send: ReturnType<typeof vi.fn<InvoiceEmailDeps["sendInvoiceEmail"]>>;
} {
  const build = vi.fn((input: InvoiceEmailInput) => ({
    attachmentFilename: `WashPro-${input.invoiceNumber}.pdf`,
    subject: `Your WashPro Invoice - ${input.invoiceNumber}`,
    text: `Hi ${input.customerName},`,
  }));
  const send = vi.fn(async () => ({
    messageId: "msg-r2-regenerated",
    sentAt: nowIso,
  }));
  return {
    build,
    deps: {
      GmailError,
      buildInvoiceEmail: build,
      isValidEmail: (value) =>
        /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/u.test(value),
      sendInvoiceEmail: send,
    },
    send,
  };
}

async function headersFor(token: string): Promise<Record<string, string>> {
  return {
    "content-type": "application/json",
    cookie: `__Host-washpro_session=${token}`,
    origin: "https://washpro.test",
    "x-csrf-token": await createCsrfToken(token, env.CSRF_SECRET),
  };
}

async function seedAsset(input: {
  readonly assetType:
    | "VEHICLE_LIVE_PHOTO"
    | "VEHICLE_PROFILE_PHOTO"
    | "INVOICE_PDF"
    | "BUSINESS_LOGO"
    | "EXPENSE_RECEIPT";
  readonly bucket?: "UPLOADS" | "INVOICES";
  readonly createdAt: string;
  readonly id: string;
  readonly objectKey: string;
  readonly sizeBytes: number;
  readonly status?: "READY" | "PENDING" | "DELETED";
}): Promise<void> {
  const bucket =
    input.bucket ?? (input.assetType === "INVOICE_PDF" ? "INVOICES" : "UPLOADS");
  const accessLevel =
    input.assetType === "INVOICE_PDF" ? "TOKEN_PROTECTED" : "PRIVATE";
  const mimeType =
    input.assetType === "INVOICE_PDF" ? "application/pdf" : "image/jpeg";
  const status = input.status ?? "READY";

  await env.DB.prepare(
    `INSERT INTO file_assets (
       id, organization_id, branch_id, bucket_name, object_key,
       mime_type, size_bytes, asset_type, access_level, upload_status,
       uploaded_by_user_id, created_at, ready_at
     ) VALUES (?, 'org-r2', 'branch-r2', ?, ?, ?, ?, ?, ?, ?, 'admin-r2', ?, ?)`,
  )
    .bind(
      input.id,
      bucket,
      input.objectKey,
      mimeType,
      input.sizeBytes,
      input.assetType,
      accessLevel,
      status,
      input.createdAt,
      status === "READY" ? input.createdAt : null,
    )
    .run();

  if (status === "READY") {
    const body =
      input.assetType === "INVOICE_PDF"
        ? new TextEncoder().encode("%PDF-1.4 stored")
        : new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    if (bucket === "INVOICES") {
      await env.INVOICES.put(input.objectKey, body);
    } else {
      await env.UPLOADS.put(input.objectKey, body);
    }
  }
}

async function seedJob(input: {
  readonly id: string;
  readonly ref: string;
  readonly status:
    | "DRAFT"
    | "WAITING"
    | "IN_PROGRESS"
    | "PAUSED"
    | "COMPLETED"
    | "CANCELLED";
}): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO wash_jobs (
       id, organization_id, branch_id, job_reference, customer_id, vehicle_id,
       assigned_user_id, assigned_user_name_snapshot, customer_name_snapshot,
       customer_phone_snapshot, vehicle_registration_snapshot,
       vehicle_type_name_snapshot, status, subtotal_minor, total_amount_minor,
       paid_amount_minor, balance_minor, tax_rate_basis_points, mandatory_photo_verified,
       mandatory_location_verified, cancellation_reason, created_by_user_id,
       updated_by_user_id, created_at, updated_at
     ) VALUES (
       ?, 'org-r2', 'branch-r2', ?, 'cust-r2', 'veh-r2',
       'admin-r2', 'R2 Admin', 'Test Customer',
       '9876543210', 'KL01AB1234',
       'Four Wheeler', ?, 50000, 50000,
       50000, 0, 0, 1,
       1, ?, 'admin-r2',
       'admin-r2', ?, ?
     )`,
  )
    .bind(
      input.id,
      input.ref,
      input.status,
      input.status === "CANCELLED" ? "Customer cancelled" : null,
      oldIso(40),
      oldIso(40),
    )
    .run();
}

async function seedVehiclePhoto(input: {
  readonly assetId: string;
  readonly id: string;
  readonly jobId: string | null;
}): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO vehicle_photos (
       id, organization_id, wash_job_id, vehicle_id, customer_id,
       file_asset_id, photo_type, capture_source, is_mandatory_capture,
       captured_at, captured_by_user_id, width_pixels, height_pixels, created_at
     ) VALUES (?, 'org-r2', ?, 'veh-r2', 'cust-r2', ?, ?, ?, ?, ?, 'admin-r2', 640, 480, ?)`,
  )
    .bind(
      input.id,
      input.jobId,
      input.assetId,
      input.jobId === null ? "OTHER" : "LIVE_BEFORE_WASH",
      input.jobId === null ? "UPLOAD" : "CAMERA",
      input.jobId === null ? 0 : 1,
      oldIso(35),
      oldIso(35),
    )
    .run();
}

async function seedInvoice(input: {
  readonly email?: string | null;
  readonly id: string;
  readonly invoiceNumber: string;
  readonly jobId: string;
  readonly logoAssetId?: string | null;
  readonly pdfAssetId: string;
}): Promise<void> {
  const snapshot = makeSnapshot(input.invoiceNumber);
  await env.DB.prepare(
    `INSERT INTO invoices (
       id, organization_id, branch_id, wash_job_id, invoice_number,
       revision_number, invoice_status, business_name_snapshot,
       business_logo_asset_id, customer_name_snapshot, customer_phone_snapshot,
       customer_email_snapshot, vehicle_registration_snapshot, subtotal_minor,
       discount_minor, taxable_amount_minor, tax_minor, rounding_minor,
       total_minor, paid_minor, balance_minor, currency_code,
       payment_status_snapshot, invoice_snapshot_json, pdf_asset_id,
       issued_at, issued_by_user_id, created_at
     ) VALUES (
       ?, 'org-r2', 'branch-r2', ?, ?,
       0, 'ISSUED', 'WashPro Studio',
       ?, 'Test Customer', '9876543210',
       ?, 'KL01AB1234', 50000,
       0, 50000, 0, 0,
       50000, 50000, 0, 'INR',
       'PAID', ?, ?,
       ?, 'admin-r2', ?
     )`,
  )
    .bind(
      input.id,
      input.jobId,
      input.invoiceNumber,
      input.logoAssetId ?? null,
      input.email === undefined ? "customer@example.com" : input.email,
      JSON.stringify(snapshot),
      input.pdfAssetId,
      oldIso(30),
      oldIso(30),
    )
    .run();
}

beforeEach(async () => {
  await env.CACHE.delete("storage:r2:prune_lock");
  await env.CACHE.delete("storage:r2:last_check");
  await env.CACHE.delete("storage:r2:quota_warning");

  await env.DB.batch([
    env.DB.prepare("DELETE FROM vehicle_photos"),
    env.DB.prepare(
      "UPDATE file_assets SET upload_status = 'DELETED' WHERE upload_status IN ('READY', 'PENDING')",
    ),
    env.DB.prepare("DELETE FROM idempotency_keys"),
    env.DB.prepare("DELETE FROM user_sessions"),
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-r2', 'R2 Storage Org', ?, ?)",
    ).bind(nowIso, nowIso),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES ('branch-r2', 'org-r2', 'MAIN', 'Main', ?, ?)",
    ).bind(nowIso, nowIso),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('admin-r2', 'org-r2', 'branch-r2', 'R2 Admin', 'r2-admin', 'r2-admin', 'unused', 'ADMIN', 'ACTIVE', '[]', ?, ?)",
    ).bind(nowIso, nowIso),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('staff-r2', 'org-r2', 'branch-r2', 'R2 Staff', 'r2-staff', 'r2-staff', 'unused', 'STAFF', 'ACTIVE', '[\"settings.manage\",\"customers.read\"]', ?, ?)",
    ).bind(nowIso, nowIso),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicle_types (id, organization_id, code, name, created_at, updated_at) VALUES ('vt-r2', 'org-r2', 'FOUR_WHEELER', 'Four Wheeler', ?, ?)",
    ).bind(nowIso, nowIso),
    env.DB.prepare(
      "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, status, total_visits_cached, created_at, updated_at) VALUES ('cust-r2', 'org-r2', 'branch-r2', 'Test Customer', 'test customer', '9876543210', '9876543210', ?, 'ACTIVE', 0, ?, ?)",
    ).bind(nowIso, nowIso, nowIso),
    env.DB.prepare(
      "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, status, created_at, updated_at) VALUES ('veh-r2', 'org-r2', 'cust-r2', 'vt-r2', 'KL01AB1234', 'KL01AB1234', 'ACTIVE', ?, ?)",
    ).bind(nowIso, nowIso),
  ]);

  const [adminHash, staffHash] = await Promise.all([
    hashSessionToken(adminRawToken, env.SESSION_PEPPER),
    hashSessionToken(staffRawToken, env.SESSION_PEPPER),
  ]);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-r2-admin', 'org-r2', 'admin-r2', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(adminHash, nowIso, nowIso),
    env.DB.prepare(
      "INSERT INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-r2-staff', 'org-r2', 'staff-r2', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(staffHash, nowIso, nowIso),
  ]);
});

describe("R2 storage quota cleanup", () => {
  it("does nothing when combined storage is below the trigger threshold", async () => {
    await seedAsset({
      assetType: "VEHICLE_LIVE_PHOTO",
      createdAt: oldIso(60),
      id: "fa-below-1",
      objectKey: "org-r2/vehicle-photos/below-1.jpg",
      sizeBytes: 400,
    });
    await seedAsset({
      assetType: "INVOICE_PDF",
      createdAt: oldIso(60),
      id: "fa-below-2",
      objectKey: "org-r2/invoices/below-2.pdf",
      sizeBytes: 400,
    });

    const result = await enforceR2StorageBudget(env, {
      now: nowDate,
      targetBytes: 450,
      triggerBytes: 900,
    });

    expect(result.skippedReason).toBe("BELOW_THRESHOLD");
    expect(result.deletedCount).toBe(0);
    expect(result.totalBytesBefore).toBe(800);
    expect(await env.UPLOADS.get("org-r2/vehicle-photos/below-1.jpg")).not.toBeNull();
    expect(await env.INVOICES.get("org-r2/invoices/below-2.pdf")).not.toBeNull();
  });

  it("prunes oldest eligible vehicle photos and invoice PDFs chronologically down to target", async () => {
    await seedJob({ id: "job-completed", ref: "WP-R2-1", status: "COMPLETED" });
    await seedJob({ id: "job-cancelled", ref: "WP-R2-2", status: "CANCELLED" });
    await seedJob({ id: "job-active", ref: "WP-R2-3", status: "IN_PROGRESS" });

    // Protected assets (logo, receipt, active job, recent photo, recent invoice)
    await seedAsset({
      assetType: "BUSINESS_LOGO",
      createdAt: oldIso(120),
      id: "fa-logo",
      objectKey: "org-r2/business-assets/logo.jpg",
      sizeBytes: 100,
    });
    await seedAsset({
      assetType: "EXPENSE_RECEIPT",
      createdAt: oldIso(110),
      id: "fa-receipt",
      objectKey: "org-r2/expense-receipts/r1.jpg",
      sizeBytes: 100,
    });
    await seedAsset({
      assetType: "VEHICLE_LIVE_PHOTO",
      createdAt: oldIso(100),
      id: "fa-active-job-photo",
      objectKey: "org-r2/vehicle-photos/active.jpg",
      sizeBytes: 100,
    });
    await seedVehiclePhoto({
      assetId: "fa-active-job-photo",
      id: "vp-active",
      jobId: "job-active",
    });

    // Oldest eligible assets (300 bytes each):
    // 1. fa-old-photo-1 (90d, COMPLETED)
    // 2. fa-old-invoice-1 (80d, INVOICE_PDF)
    // 3. fa-old-photo-2 (70d, CANCELLED)
    // 4. fa-old-photo-3 (60d, unlinked) — should survive once target is reached
    await seedAsset({
      assetType: "VEHICLE_LIVE_PHOTO",
      createdAt: oldIso(90),
      id: "fa-old-photo-1",
      objectKey: "org-r2/vehicle-photos/old-1.jpg",
      sizeBytes: 300,
    });
    await seedVehiclePhoto({
      assetId: "fa-old-photo-1",
      id: "vp-old-1",
      jobId: "job-completed",
    });

    await seedAsset({
      assetType: "INVOICE_PDF",
      createdAt: oldIso(80),
      id: "fa-old-invoice-1",
      objectKey: "org-r2/invoices/old-1.pdf",
      sizeBytes: 300,
    });
    await seedInvoice({
      id: "inv-old-1",
      invoiceNumber: "INV-R2-0001",
      jobId: "job-completed",
      pdfAssetId: "fa-old-invoice-1",
    });

    await seedAsset({
      assetType: "VEHICLE_LIVE_PHOTO",
      createdAt: oldIso(70),
      id: "fa-old-photo-2",
      objectKey: "org-r2/vehicle-photos/old-2.jpg",
      sizeBytes: 300,
    });
    await seedVehiclePhoto({
      assetId: "fa-old-photo-2",
      id: "vp-old-2",
      jobId: "job-cancelled",
    });

    await seedAsset({
      assetType: "VEHICLE_PROFILE_PHOTO",
      createdAt: oldIso(60),
      id: "fa-old-photo-3",
      objectKey: "org-r2/vehicle-photos/old-3.jpg",
      sizeBytes: 300,
    });

    // Recent assets (< 7 days old)
    await seedAsset({
      assetType: "VEHICLE_LIVE_PHOTO",
      createdAt: oldIso(2),
      id: "fa-recent-photo",
      objectKey: "org-r2/vehicle-photos/recent.jpg",
      sizeBytes: 150,
    });
    await seedAsset({
      assetType: "INVOICE_PDF",
      createdAt: oldIso(1),
      id: "fa-recent-invoice",
      objectKey: "org-r2/invoices/recent.pdf",
      sizeBytes: 150,
    });

    // Total = 100+100+100+300+300+300+300+150+150 = 1800 bytes
    // Trigger = 1000, Target = 900 -> needs to delete 900 bytes (exact first 3 eligible!)
    const result = await enforceR2StorageBudget(env, {
      minProtectedAgeDays: 7,
      now: nowDate,
      targetBytes: 900,
      triggerBytes: 1000,
    });

    expect(result.skippedReason).toBeUndefined();
    expect(result.deletedCount).toBe(3);
    expect(result.deletedPhotosCount).toBe(2);
    expect(result.deletedInvoicesCount).toBe(1);
    expect(result.freedBytes).toBe(900);
    expect(result.totalBytesBefore).toBe(1800);
    expect(result.totalBytesAfter).toBe(900);

    // Deleted from R2
    expect(await env.UPLOADS.get("org-r2/vehicle-photos/old-1.jpg")).toBeNull();
    expect(await env.INVOICES.get("org-r2/invoices/old-1.pdf")).toBeNull();
    expect(await env.UPLOADS.get("org-r2/vehicle-photos/old-2.jpg")).toBeNull();

    // Preserved in R2
    expect(await env.UPLOADS.get("org-r2/business-assets/logo.jpg")).not.toBeNull();
    expect(await env.UPLOADS.get("org-r2/expense-receipts/r1.jpg")).not.toBeNull();
    expect(await env.UPLOADS.get("org-r2/vehicle-photos/active.jpg")).not.toBeNull();
    expect(await env.UPLOADS.get("org-r2/vehicle-photos/old-3.jpg")).not.toBeNull();
    expect(await env.UPLOADS.get("org-r2/vehicle-photos/recent.jpg")).not.toBeNull();
    expect(await env.INVOICES.get("org-r2/invoices/recent.pdf")).not.toBeNull();

    // vehicle_photos links removed for deleted photos, kept for active job
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM vehicle_photos").first<number>(
        "count",
      ),
    ).toBe(1);
    // wash_jobs and invoices rows untouched
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM wash_jobs").first<number>(
        "count",
      ),
    ).toBe(3);
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM invoices").first<number>(
        "count",
      ),
    ).toBe(1);

    // Deleted photo excluded from /uploads/photos/:id and customer history
    const photoBytesRes = await app.request(
      "/api/v1/uploads/photos/vp-old-1",
      { headers: await headersFor(adminRawToken) },
      env,
    );
    expect(photoBytesRes.status).toBe(404);

    const historyRes = await app.request(
      "/api/v1/customers/cust-r2/history",
      { headers: await headersFor(adminRawToken) },
      env,
    );
    expect(historyRes.status).toBe(200);
    const historyBody = await historyRes.json<{
      data: { photos: { id: string }[] };
    }>();
    expect(historyBody.data.photos.map((p) => p.id)).toEqual(["vp-active"]);

    // INFO summary audit logged
    const audit = await env.DB.prepare(
      "SELECT severity, new_value_json FROM audit_logs WHERE organization_id = 'org-r2' AND action = 'R2_STORAGE_QUOTA_PRUNED' ORDER BY created_at DESC LIMIT 1",
    ).first<{ severity: string; new_value_json: string }>();
    expect(audit).not.toBeNull();
    expect(audit?.severity).toBe("INFO");
    expect(JSON.parse(audit?.new_value_json ?? "{}")).toMatchObject({
      deletedCount: 3,
      deletedInvoicesCount: 1,
      deletedPhotosCount: 2,
      freedBytes: 900,
    });
  });

  it("regenerates pruned invoice PDFs on demand for download and email without re-uploading to R2", async () => {
    await seedJob({ id: "job-inv-regen", ref: "WP-R2-REGEN", status: "COMPLETED" });
    await seedAsset({
      assetType: "INVOICE_PDF",
      createdAt: oldIso(45),
      id: "fa-inv-regen",
      objectKey: "org-r2/invoices/regen.pdf",
      sizeBytes: 1200,
    });
    await seedInvoice({
      id: "inv-regen",
      invoiceNumber: "INV-R2-REGEN",
      jobId: "job-inv-regen",
      pdfAssetId: "fa-inv-regen",
    });

    const prune = await enforceR2StorageBudget(env, {
      minProtectedAgeDays: 7,
      now: nowDate,
      targetBytes: 500,
      triggerBytes: 1000,
    });
    expect(prune.deletedInvoicesCount).toBe(1);
    expect(await env.INVOICES.get("org-r2/invoices/regen.pdf")).toBeNull();

    // 1. Download endpoint regenerates valid PDF on the fly
    const pdfRes = await app.request(
      "/api/v1/invoices/inv-regen/pdf",
      { headers: await headersFor(adminRawToken) },
      env,
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe("%PDF-");

    // 2. Email flow regenerates valid PDF attachment on the fly
    const { deps, send } = makeEmailDeps();
    const emailResult = await sendInvoiceEmailForInvoice(
      env,
      adminAuth,
      "inv-regen",
      "idem-r2-regen-1",
      "req-r2-regen",
      deps,
    );
    expect(emailResult).toMatchObject({
      invoiceId: "inv-regen",
      invoiceNumber: "INV-R2-REGEN",
    });
    expect(send).toHaveBeenCalledTimes(1);
    const sentAttachment = send.mock.calls[0]?.[1].attachmentBytes;
    expect(sentAttachment).toBeDefined();
    expect(new TextDecoder().decode(sentAttachment!.slice(0, 5))).toBe("%PDF-");

    // 3. R2 object was NOT re-uploaded and file_assets remains DELETED
    expect(await env.INVOICES.get("org-r2/invoices/regen.pdf")).toBeNull();
    expect(
      await env.DB.prepare(
        "SELECT upload_status FROM file_assets WHERE id = 'fa-inv-regen'",
      ).first<string>("upload_status"),
    ).toBe("DELETED");
  });

  it("logs a WARNING audit when storage stays above trigger and no eligible old files exist", async () => {
    await seedAsset({
      assetType: "BUSINESS_LOGO",
      createdAt: oldIso(90),
      id: "fa-only-logo",
      objectKey: "org-r2/business-assets/only-logo.jpg",
      sizeBytes: 600,
    });
    await seedAsset({
      assetType: "VEHICLE_LIVE_PHOTO",
      createdAt: oldIso(1),
      id: "fa-only-recent",
      objectKey: "org-r2/vehicle-photos/only-recent.jpg",
      sizeBytes: 600,
    });

    const result = await enforceR2StorageBudget(env, {
      minProtectedAgeDays: 7,
      now: nowDate,
      targetBytes: 400,
      triggerBytes: 1000,
    });

    expect(result.deletedCount).toBe(0);
    expect(result.exhaustedEligible).toBe(true);
    expect(result.warningLogged).toBe(true);

    const warning = await env.DB.prepare(
      "SELECT severity, reason FROM audit_logs WHERE organization_id = 'org-r2' AND action = 'R2_STORAGE_QUOTA_WARNING' ORDER BY created_at DESC LIMIT 1",
    ).first<{ severity: string; reason: string }>();
    expect(warning).toEqual({
      reason: "R2_STORAGE_QUOTA_EXHAUSTED",
      severity: "WARNING",
    });
  });

  it("counts PENDING assets across both buckets and exposes accurate summary data", async () => {
    await seedAsset({
      assetType: "VEHICLE_LIVE_PHOTO",
      createdAt: oldIso(3),
      id: "fa-sum-photo",
      objectKey: "org-r2/vehicle-photos/sum.jpg",
      sizeBytes: 250,
    });
    await seedAsset({
      assetType: "INVOICE_PDF",
      createdAt: oldIso(3),
      id: "fa-sum-inv",
      objectKey: "org-r2/invoices/sum.pdf",
      sizeBytes: 350,
      status: "PENDING",
    });
    await seedAsset({
      assetType: "BUSINESS_LOGO",
      createdAt: oldIso(10),
      id: "fa-sum-logo",
      objectKey: "org-r2/business-assets/sum.jpg",
      sizeBytes: 100,
    });
    await seedAsset({
      assetType: "EXPENSE_RECEIPT",
      createdAt: oldIso(10),
      id: "fa-sum-receipt",
      objectKey: "org-r2/expense-receipts/sum.jpg",
      sizeBytes: 200,
    });
    await seedAsset({
      assetType: "VEHICLE_LIVE_PHOTO",
      createdAt: oldIso(40),
      id: "fa-sum-deleted",
      objectKey: "org-r2/vehicle-photos/deleted.jpg",
      sizeBytes: 9999,
      status: "DELETED",
    });

    const summary = await getR2StorageSummary(env, "org-r2");
    expect(summary.accountTotalBytes).toBe(900);
    expect(summary.organizationTotalBytes).toBe(900);
    expect(summary.freeTierBytes).toBe(R2_FREE_TIER_BYTES);
    expect(summary.triggerBytes).toBe(R2_CLEANUP_TRIGGER_BYTES);
    expect(summary.targetBytes).toBe(R2_CLEANUP_TARGET_BYTES);
    expect(summary.breakdown.vehiclePhotos).toEqual({ bytes: 250, count: 1 });
    expect(summary.breakdown.invoicePdfs).toEqual({ bytes: 350, count: 1 });
    expect(summary.breakdown.businessLogos).toEqual({ bytes: 100, count: 1 });
    expect(summary.breakdown.expenseReceipts).toEqual({ bytes: 200, count: 1 });
  });

  it("restricts GET /api/v1/settings/storage to administrators", async () => {
    const anon = await app.request("/api/v1/settings/storage", {}, env);
    expect(anon.status).toBe(401);

    const staff = await app.request(
      "/api/v1/settings/storage",
      { headers: await headersFor(staffRawToken) },
      env,
    );
    expect(staff.status).toBe(403);

    const admin = await app.request(
      "/api/v1/settings/storage",
      { headers: await headersFor(adminRawToken) },
      env,
    );
    expect(admin.status).toBe(200);
    const body = await admin.json<{
      data: {
        freeTierBytes: number;
        targetBytes: number;
        triggerBytes: number;
      };
      success: boolean;
    }>();
    expect(body.success).toBe(true);
    expect(body.data.freeTierBytes).toBe(10_000_000_000);
    expect(body.data.triggerBytes).toBe(9_000_000_000);
    expect(body.data.targetBytes).toBe(4_500_000_000);
  });
});
