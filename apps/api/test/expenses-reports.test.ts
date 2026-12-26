import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app";
import { createCsrfToken, hashSessionToken } from "../src/security/tokens";

const rawToken = "expense-report-session-token";
const staffRawToken = "expense-report-staff-session-token";
const timestamp = "2026-07-23T14:00:00.000Z";

beforeEach(async () => {
  const tokenHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);
  const staffTokenHash = await hashSessionToken(
    staffRawToken,
    env.SESSION_PEPPER,
  );
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO organizations (id, display_name, created_at, updated_at) VALUES ('org-report', 'Report Test', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES ('branch-report', 'org-report', 'MAIN', 'Main', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, created_at, updated_at) VALUES ('admin-report', 'org-report', 'branch-report', 'Report Admin', 'report-admin', 'report-admin', 'unused', 'ADMIN', 'ACTIVE', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-report', 'org-report', 'admin-report', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(tokenHash, timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO expense_categories (id, organization_id, code, name, created_at, updated_at) VALUES ('category-report', 'org-report', 'CHEMICALS', 'Chemicals', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, permissions_json, created_at, updated_at) VALUES ('staff-report', 'org-report', 'branch-report', 'Report Staff', 'report-staff', 'report-staff', 'unused', 'STAFF', 'ACTIVE', '[\"reports.profit\"]', ?, ?)",
    ).bind(timestamp, timestamp),
    env.DB.prepare(
      "INSERT OR IGNORE INTO user_sessions (id, organization_id, user_id, token_hash, status, created_at, last_seen_at, expires_at) VALUES ('session-report-staff', 'org-report', 'staff-report', ?, 'ACTIVE', ?, ?, '2099-01-01T00:00:00.000Z')",
    ).bind(staffTokenHash, timestamp, timestamp),
  ]);
});

async function headers(token = rawToken): Promise<Record<string, string>> {
  return {
    "content-type": "application/json",
    cookie: `__Host-washpro_session=${token}`,
    origin: "https://washpro.test",
    "x-csrf-token": await createCsrfToken(token, env.CSRF_SECRET),
  };
}

describe("expenses and reporting", () => {
  it("uses payment-minus-refund accounting consistently and cancels instead of deleting", async () => {
    const mutationHeaders = await headers();
    const expenseResponse = await app.request(
      "/api/v1/expenses",
      {
        body: JSON.stringify({
          amountMinor: 3000,
          categoryId: "category-report",
          description: "Car shampoo",
          expenseDate: "2026-07-23",
          idempotencyKey: "expense-key-0000001",
          paymentMethod: "UPI",
          title: "Cleaning supplies",
        }),
        headers: mutationHeaders,
        method: "POST",
      },
      env,
    );
    expect(expenseResponse.status).toBe(201);
    const expense = await expenseResponse.json<{
      data: { id: string; version: number };
    }>();

    const summary = await app.request(
      "/api/v1/dashboard/summary?from=2026-07-23&to=2026-07-23",
      { headers: { cookie: mutationHeaders["cookie"] ?? "" } },
      env,
    );
    expect(summary.status).toBe(200);
    expect(await summary.json()).toMatchObject({
      data: { expensesMinor: 3000, netProfitMinor: -3000, revenueMinor: 0 },
    });

    const cancelled = await app.request(
      `/api/v1/expenses/${expense.data.id}/cancel`,
      {
        body: JSON.stringify({
          reason: "Entered against wrong date",
          version: expense.data.version,
        }),
        headers: mutationHeaders,
        method: "POST",
      },
      env,
    );
    expect(cancelled.status).toBe(200);
    expect(
      await env.DB.prepare("SELECT status FROM expenses WHERE id = ?")
        .bind(expense.data.id)
        .first("status"),
    ).toBe("CANCELLED");

    const report = await app.request(
      "/api/v1/reports/profit?from=2026-07-23&to=2026-07-23",
      { headers: { cookie: mutationHeaders["cookie"] ?? "" } },
      env,
    );
    expect(report.status).toBe(200);
    expect(await report.json()).toMatchObject({
      data: { expensesMinor: 0, netProfitMinor: 0, revenueMinor: 0 },
    });

    const exported = await app.request(
      "/api/v1/reports/export",
      {
        body: JSON.stringify({
          format: "CSV",
          from: "2026-07-23",
          report: "expenses",
          to: "2026-07-23",
        }),
        headers: mutationHeaders,
        method: "POST",
      },
      env,
    );
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-type")).toContain("text/csv");
    const csv = await exported.text();
    expect(csv.split("\r\n")[0]).toBe(
      '"Date","Reference","Category","Title","Amount","Payment","Status"',
    );
    expect(csv).toContain(
      '"Chemicals","Cleaning supplies",30.00,"UPI","CANCELLED"',
    );
    expect(csv).not.toContain("3000");
    expect(csv).not.toContain("minor");

    const injected = await app.request(
      "/api/v1/expenses",
      {
        body: JSON.stringify({
          amountMinor: 1500,
          categoryId: "category-report",
          description: "Formula injection attempt",
          expenseDate: "2026-07-23",
          idempotencyKey: "expense-key-0000002",
          paymentMethod: "CASH",
          title: '=1+1"',
        }),
        headers: mutationHeaders,
        method: "POST",
      },
      env,
    );
    expect(injected.status).toBe(201);
    const injectedCsv = await (
      await app.request(
        "/api/v1/reports/export",
        {
          body: JSON.stringify({
            format: "CSV",
            from: "2026-07-23",
            report: "expenses",
            to: "2026-07-23",
          }),
          headers: mutationHeaders,
          method: "POST",
        },
        env,
      )
    ).text();
    expect(injectedCsv).toContain('"=1+1"""');
    expect(injectedCsv).not.toContain("=1+1,");
    expect(injectedCsv).toContain("15.00");

    const pdf = await app.request(
      "/api/v1/reports/export",
      {
        body: JSON.stringify({
          format: "PDF",
          from: "2026-07-23",
          report: "expenses",
          to: "2026-07-23",
        }),
        headers: mutationHeaders,
        method: "POST",
      },
      env,
    );
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toContain("application/pdf");
    expect(
      new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5)),
    ).toBe("%PDF-");

    const profitExport = await app.request(
      "/api/v1/reports/export",
      {
        body: JSON.stringify({
          format: "CSV",
          from: "2026-07-23",
          report: "profit",
          to: "2026-07-23",
        }),
        headers: mutationHeaders,
        method: "POST",
      },
      env,
    );
    expect(profitExport.status).toBe(200);
    const profitCsv = await profitExport.text();
    expect(profitCsv.split("\r\n")[0]).toBe(
      '"Expenses","From","Net profit","Revenue","To"',
    );
    expect(profitCsv).toContain("15.00,2026-07-23,-15.00,0.00,2026-07-23");

    const category = await app.request(
      "/api/v1/expense-categories",
      {
        body: JSON.stringify({
          code: "utilities",
          displayOrder: 3,
          name: "Utilities",
        }),
        headers: mutationHeaders,
        method: "POST",
      },
      env,
    );
    expect(category.status).toBe(201);
    const categoryId = (await category.json<{ data: { id: string } }>()).data
      .id;
    const categoryUpdate = await app.request(
      `/api/v1/expense-categories/${categoryId}`,
      {
        body: JSON.stringify({ isActive: false, name: "Site utilities" }),
        headers: mutationHeaders,
        method: "PATCH",
      },
      env,
    );
    expect(categoryUpdate.status).toBe(200);
    expect(await categoryUpdate.json()).toMatchObject({
      data: { is_active: 0, name: "Site utilities" },
    });
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM audit_logs WHERE organization_id = 'org-report' AND record_type = 'EXPENSE_CATEGORY'",
      ).first<number>("count"),
    ).toBe(2);
  });

  it("exports only the reports a staff member has permission for", async () => {
    const staffHeaders = await headers(staffRawToken);
    const profit = await app.request(
      "/api/v1/reports/profit?from=2026-07-23&to=2026-07-23",
      { headers: staffHeaders },
      env,
    );
    expect(profit.status).toBe(200);

    const revenue = await app.request(
      "/api/v1/reports/revenue?from=2026-07-23&to=2026-07-23",
      { headers: staffHeaders },
      env,
    );
    expect(revenue.status).toBe(403);

    const profitExport = await app.request(
      "/api/v1/reports/export",
      {
        body: JSON.stringify({
          format: "CSV",
          from: "2026-07-23",
          report: "profit",
          to: "2026-07-23",
        }),
        headers: staffHeaders,
        method: "POST",
      },
      env,
    );
    expect(profitExport.status).toBe(200);

    const revenueExport = await app.request(
      "/api/v1/reports/export",
      {
        body: JSON.stringify({
          format: "CSV",
          from: "2026-07-23",
          report: "revenue",
          to: "2026-07-23",
        }),
        headers: staffHeaders,
        method: "POST",
      },
      env,
    );
    expect(revenueExport.status).toBe(403);
    expect(
      (await revenueExport.json<{ error: { code: string } }>()).error.code,
    ).toBe("AUTH_PERMISSION_DENIED");
  });

  it("validates export input before checking report permission", async () => {
    const response = await app.request(
      "/api/v1/reports/export",
      {
        body: JSON.stringify({ report: "unknown" }),
        headers: await headers(staffRawToken),
        method: "POST",
      },
      env,
    );
    expect(response.status).toBe(422);
  });

  it("buckets early-morning IST payments into the business-local day for summary, profit, and revenue reports", async () => {
    const authHeaders = await headers();
    // 2026-07-22T20:00:00.000Z == 2026-07-23 01:30:00 IST (UTC+5:30)
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO business_settings (id, organization_id, setting_key, value_type, value_text, updated_at) VALUES ('tz-report', 'org-report', 'business.timezone', 'STRING', 'Asia/Kolkata', ?)",
      ).bind(timestamp),
      env.DB.prepare(
        "INSERT OR IGNORE INTO customers (id, organization_id, home_branch_id, full_name, name_search, phone, phone_normalized, registered_at, created_at, updated_at) VALUES ('cust-tz-report', 'org-report', 'branch-report', 'TZ Customer', 'tz customer', '9876543999', '+919876543999', ?, ?, ?)",
      ).bind(timestamp, timestamp, timestamp),
      env.DB.prepare(
        "INSERT OR IGNORE INTO vehicle_types (id, organization_id, code, name, created_at, updated_at) VALUES ('vt-tz-report', 'org-report', 'FOUR_WHEELER', 'Four Wheeler', ?, ?)",
      ).bind(timestamp, timestamp),
      env.DB.prepare(
        "INSERT OR IGNORE INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, created_at, updated_at) VALUES ('veh-tz-report', 'org-report', 'cust-tz-report', 'vt-tz-report', 'KL 01 TZ 0001', 'KL01TZ0001', ?, ?)",
      ).bind(timestamp, timestamp),
      env.DB.prepare(
        "INSERT INTO wash_jobs (id, organization_id, branch_id, job_reference, customer_id, vehicle_id, assigned_user_id, customer_name_snapshot, customer_phone_snapshot, vehicle_registration_snapshot, vehicle_type_name_snapshot, status, payment_status, subtotal_minor, total_discount_minor, taxable_amount_minor, tax_minor, total_amount_minor, paid_amount_minor, refunded_amount_minor, balance_minor, created_by_user_id, created_at, updated_at) VALUES ('job-tz-report', 'org-report', 'branch-report', 'WJ-TZ-001', 'cust-tz-report', 'veh-tz-report', 'admin-report', 'TZ Customer', '9876543999', 'KL 01 TZ 0001', 'Four Wheeler', 'COMPLETED', 'PAID', 50000, 0, 50000, 0, 50000, 50000, 0, 0, 'admin-report', '2026-07-22T19:30:00.000Z', '2026-07-22T20:00:00.000Z')",
      ),
      env.DB.prepare(
        "INSERT INTO payments (id, organization_id, branch_id, wash_job_id, transaction_type, amount_minor, payment_method, status, paid_at, received_by_user_id, idempotency_key, created_at) VALUES ('pay-tz-report', 'org-report', 'branch-report', 'job-tz-report', 'PAYMENT', 50000, 'UPI', 'SUCCESS', '2026-07-22T20:00:00.000Z', 'admin-report', 'pay-tz-report-idem-0001', '2026-07-22T20:00:00.000Z')",
      ),
    ]);

    const prevDay = await app.request(
      "/api/v1/reports/profit?from=2026-07-22&to=2026-07-22",
      { headers: authHeaders },
      env,
    );
    expect(await prevDay.json()).toMatchObject({
      data: { revenueMinor: 0 },
    });

    const localDay = await app.request(
      "/api/v1/reports/profit?from=2026-07-23&to=2026-07-23",
      { headers: authHeaders },
      env,
    );
    expect(await localDay.json()).toMatchObject({
      data: { revenueMinor: 50000 },
    });

    const revReport = await app.request(
      "/api/v1/reports/revenue?from=2026-07-22&to=2026-07-23",
      { headers: authHeaders },
      env,
    );
    expect(await revReport.json()).toMatchObject({
      data: [{ financial_date: "2026-07-23", revenue_minor: 50000 }],
    });
  });
});
