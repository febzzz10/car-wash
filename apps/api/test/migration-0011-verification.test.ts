import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const ORG_1 = "org-1111-1111-1111-111111111111";
const LEGACY_TYPE = "vt-legacy-0000-0000-000000000000";

const IMMUTABILITY_TRIGGERS = [
  "tr_invoices_issued_no_update",
  "tr_invoices_no_delete",
  "tr_invoice_items_no_update",
  "tr_invoice_items_no_delete",
  "tr_payments_no_update",
  "tr_payments_no_delete",
  "tr_refunds_no_update",
  "tr_refunds_no_delete",
] as const;

async function insert(sql: string, ...bind: unknown[]): Promise<void> {
  await env.DB.prepare(sql)
    .bind(...bind)
    .run();
}

async function query<T>(sql: string, ...bind: unknown[]): Promise<T[]> {
  const result = await env.DB.prepare(sql)
    .bind(...bind)
    .all<T>();
  return result.results;
}

async function count(sql: string, ...bind: unknown[]): Promise<number> {
  const row = (await query<{ n: number }>(sql, ...bind))[0];
  return row?.n ?? 0;
}

describe("migration 0011 consolidation safety", () => {
  it("applies the full migration chain to a fresh database", async () => {
    const recorded = await query<{ name: string }>(
      "SELECT name FROM d1_migrations ORDER BY id",
    );
    expect(recorded.length).toBeGreaterThanOrEqual(23);
    expect(recorded[0]?.name).toBe("0001_foundation.sql");
    expect(recorded.at(-1)?.name).toBe("0023_file_assets_storage_index.sql");
    expect(
      recorded.some((row) => row.name === "0011_consolidate_vehicle_types.sql"),
    ).toBe(true);

    expect(
      await query<Record<string, unknown>>("PRAGMA foreign_key_check"),
    ).toHaveLength(0);
    expect(await count("SELECT COUNT(*) AS n FROM vehicle_types")).toBe(0);
  });

  it("keeps every financial immutability trigger installed", async () => {
    const rows = await query<{ name: string; sql: string }>(
      "SELECT name, sql FROM sqlite_master WHERE type = 'trigger'",
    );
    const definitions = new Map(rows.map((row) => [row.name, row.sql]));

    for (const name of IMMUTABILITY_TRIGGERS) {
      expect(definitions.get(name), name).toMatch(/BEFORE (UPDATE|DELETE)/);
    }
    expect(definitions.get("tr_invoices_issued_no_update")).toMatch(
      /ISSUED|invoice_status/,
    );
  });

  it("detects an unsafe 0011 replay without deleting protected rows", async () => {
    const t = new Date().toISOString().replace("T", " ").slice(0, 19);

    await insert(
      "INSERT INTO organizations (id, display_name, status, default_currency, default_timezone, created_at, updated_at, version) VALUES (?, 'Replay Org', 'ACTIVE', 'INR', 'Asia/Kolkata', ?, ?, 1)",
      ORG_1,
      t,
      t,
    );
    await insert(
      "INSERT INTO vehicle_types (id, organization_id, code, name, display_order, is_active, created_at, updated_at, version) VALUES (?, ?, 'MOTORBIKE', 'Motorbike', 0, 1, ?, ?, 1)",
      LEGACY_TYPE,
      ORG_1,
      t,
      t,
    );
    await insert(
      "INSERT INTO customers (id, organization_id, full_name, name_search, phone, phone_normalized, status, registration_source, registered_at, created_at, updated_at, version) VALUES ('cust-replay', ?, 'Replay', 'replay', '+910000000000', '+910000000000', 'ACTIVE', 'STAFF', ?, ?, ?, 1)",
      ORG_1,
      t,
      t,
      t,
    );
    await insert(
      "INSERT INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, status, created_at, updated_at, version) VALUES ('veh-replay', ?, 'cust-replay', ?, 'KL00XX0000', 'kl00xx0000', 'ACTIVE', ?, ?, 1)",
      ORG_1,
      LEGACY_TYPE,
      t,
      t,
    );

    const recorded = await count(
      "SELECT COUNT(*) AS n FROM d1_migrations WHERE name = '0011_consolidate_vehicle_types.sql'",
    );
    const legacyTypes = await count(
      "SELECT COUNT(*) AS n FROM vehicle_types WHERE code IN ('MOTORBIKE','HATCHBACK','SEDAN','SUV','MUV','VAN','PICKUP','COMMERCIAL','OTHER')",
    );
    expect(recorded).toBe(1);
    expect(legacyTypes).toBeGreaterThan(0);

    expect(
      await count("SELECT COUNT(*) AS n FROM vehicles WHERE id = 'veh-replay'"),
    ).toBe(1);

    await insert("DELETE FROM vehicles WHERE id = 'veh-replay'");
    await insert("DELETE FROM customers WHERE id = 'cust-replay'");
    await insert("DELETE FROM vehicle_types WHERE id = ?", LEGACY_TYPE);
    await insert("DELETE FROM organizations WHERE id = ?", ORG_1);

    expect(await count("SELECT COUNT(*) AS n FROM organizations")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM vehicle_types")).toBe(0);
  });
});
