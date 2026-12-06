import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { fingerprintRows } from "../tools/cloudflare-migration/lib.mjs";
import { analyzeMigrationState } from "../tools/cloudflare-migration/migration-safety.mjs";

export const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const MIGRATIONS_DIR = resolve(ROOT, "apps/api/migrations");

export const PROTECTED_TABLES = [
  "payments",
  "refunds",
  "invoices",
  "invoice_items",
  "wash_jobs",
  "wash_job_items",
  "timer_events",
  "timer_adjustments",
  "location_captures",
  "vehicle_photos",
  "customers",
  "vehicles",
  "coupon_redemptions",
  "referral_redemptions",
  "referral_rewards",
  "referral_reward_transactions",
];

export function migrationFiles() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => {
      const content = readFileSync(resolve(MIGRATIONS_DIR, name), "utf8");
      return { content, name };
    });
}

export function createScratchDatabase(path) {
  const database = new DatabaseSync(path);
  database.exec("PRAGMA foreign_keys = ON;");
  for (const file of migrationFiles()) database.exec(file.content);
  database.exec(
    "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);",
  );
  const insert = database.prepare(
    "INSERT INTO d1_migrations (name) VALUES (?)",
  );
  for (const file of migrationFiles()) insert.run(file.name);
  return database;
}

export function runSql(database) {
  return (sql) => database.prepare(sql).all();
}

export function integrity(database) {
  return {
    foreignKeyViolations: database.prepare("PRAGMA foreign_key_check").all(),
    integrityMessages: database
      .prepare("PRAGMA integrity_check")
      .all()
      .map((row) => row.integrity_check),
  };
}

export function analyze(database) {
  return analyzeMigrationState({
    files: migrationFiles(),
    recorded: database
      .prepare("SELECT id, name, applied_at FROM d1_migrations ORDER BY id")
      .all(),
    runSql: runSql(database),
    ...integrity(database),
  });
}

export function tableSnapshot(database, tables) {
  return Object.fromEntries(
    tables.map((table) => {
      const columns = database
        .prepare(`PRAGMA table_info("${table}")`)
        .all()
        .map((column) => column.name);
      const rows = database.prepare(`SELECT * FROM "${table}"`).all();
      return [
        table,
        { count: rows.length, fingerprint: fingerprintRows(columns, rows) },
      ];
    }),
  );
}

export const ORG_1 = "org-1111-1111-1111-111111111111";
export const ORG_2 = "org-2222-2222-2222-222222222222";
export const BRANCH_1 = "br-1111-1111-1111-111111111111";
export const BRANCH_2 = "br-2222-2222-2222-222222222222";
export const USER_1 = "usr-1111-1111-1111-111111111111";
export const USER_2 = "usr-2222-2222-2222-222222222222";
export const LEGACY_CODES = [
  "MOTORBIKE",
  "HATCHBACK",
  "SEDAN",
  "SUV",
  "MUV",
  "VAN",
  "PICKUP",
  "COMMERCIAL",
  "OTHER",
];

export function legacyTypeId(orgIndex, typeIndex) {
  return `vt-${orgIndex}-${typeIndex}-${"0".repeat(24)}`;
}

export function seedLegacyFixture(database) {
  const insert = (sql) => database.prepare(sql).run();
  const t = "2026-08-01 10:00:00";
  insert(
    `INSERT INTO organizations (id, display_name, status, default_currency, default_timezone, created_at, updated_at, version) VALUES ('${ORG_1}', 'Org One', 'ACTIVE', 'INR', 'Asia/Kolkata', '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO organizations (id, display_name, status, default_currency, default_timezone, created_at, updated_at, version) VALUES ('${ORG_2}', 'Org Two', 'ACTIVE', 'INR', 'Asia/Kolkata', '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO branches (id, organization_id, code, name, allowed_radius_meters, minimum_gps_accuracy_meters, is_active, created_at, updated_at, version) VALUES ('${BRANCH_1}', '${ORG_1}', 'MAIN', 'Main', 100, 50, 1, '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO branches (id, organization_id, code, name, allowed_radius_meters, minimum_gps_accuracy_meters, is_active, created_at, updated_at, version) VALUES ('${BRANCH_2}', '${ORG_2}', 'MAIN', 'Main', 100, 50, 1, '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, created_at, updated_at, version) VALUES ('${USER_1}', '${ORG_1}', '${BRANCH_1}', 'Admin', 'admin0', 'admin0', 'x', 'ADMIN', 'ACTIVE', '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO users (id, organization_id, default_branch_id, full_name, username, username_normalized, password_hash, role, status, created_at, updated_at, version) VALUES ('${USER_2}', '${ORG_2}', '${BRANCH_2}', 'Admin', 'admin1', 'admin1', 'x', 'ADMIN', 'ACTIVE', '${t}', '${t}', 1)`,
  );
  for (const [orgIndex, organizationId] of [ORG_1, ORG_2].entries()) {
    for (const [typeIndex, code] of LEGACY_CODES.entries()) {
      insert(
        `INSERT INTO vehicle_types (id, organization_id, code, name, display_order, is_active, created_at, updated_at, version) VALUES ('${legacyTypeId(orgIndex, typeIndex)}', '${organizationId}', '${code}', '${code}', ${typeIndex}, 1, '${t}', '${t}', 1)`,
      );
    }
  }
  for (const [orgIndex, organizationId] of [ORG_1, ORG_2].entries()) {
    insert(
      `INSERT INTO customers (id, organization_id, full_name, name_search, phone, phone_normalized, status, registration_source, registered_at, created_at, updated_at, version) VALUES ('cust-${orgIndex + 1}', '${organizationId}', 'Customer ${orgIndex + 1}', 'customer', '+91000${orgIndex}', '+91000${orgIndex}', 'ACTIVE', 'STAFF', '${t}', '${t}', '${t}', 1)`,
    );
  }
  insert(
    `INSERT INTO customers (id, organization_id, full_name, name_search, phone, phone_normalized, status, registration_source, registered_at, created_at, updated_at, version) VALUES ('cust-ref', '${ORG_1}', 'Ref', 'ref', '+919999', '+919999', 'ACTIVE', 'STAFF', '${t}', '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, status, created_at, updated_at, version) VALUES ('veh-1', '${ORG_1}', 'cust-1', '${legacyTypeId(0, 0)}', 'KL01AA1000', 'kl01aa1000', 'ACTIVE', '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO vehicles (id, organization_id, customer_id, vehicle_type_id, registration_number, registration_normalized, status, created_at, updated_at, version) VALUES ('veh-2', '${ORG_2}', 'cust-2', '${legacyTypeId(1, 3)}', 'KL02BB2000', 'kl02bb2000', 'ACTIVE', '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO file_assets (id, organization_id, bucket_name, object_key, mime_type, size_bytes, asset_type, access_level, upload_status, created_at) VALUES ('fa-1', '${ORG_1}', 'test', 'test.jpg', 'image/jpeg', 1000, 'VEHICLE_LIVE_PHOTO', 'PRIVATE', 'READY', '${t}')`,
  );
  insert(
    `INSERT INTO services (id, organization_id, code, name, service_kind, base_price_minor, display_order, is_active, created_at, updated_at, version) VALUES ('svc-1', '${ORG_1}', 'WASH', 'Basic Wash', 'PRIMARY', 5000, 0, 1, '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO coupons (id, organization_id, code, code_normalized, discount_type, discount_value, start_at, expires_at, is_active, created_by_user_id, created_at, updated_at, version) VALUES ('cpn-1', '${ORG_1}', 'WELCOME', 'welcome', 'PERCENTAGE', 1000, '${t}', '2099-12-31 23:59:59', 1, '${USER_1}', '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO coupon_eligible_vehicle_types (coupon_id, vehicle_type_id) VALUES ('cpn-1', '${legacyTypeId(0, 0)}')`,
  );
  insert(
    `INSERT INTO coupon_eligible_vehicle_types (coupon_id, vehicle_type_id) VALUES ('cpn-1', '${legacyTypeId(0, 3)}')`,
  );
  insert(
    `INSERT INTO coupon_eligible_vehicle_types (coupon_id, vehicle_type_id) VALUES ('cpn-1', '${legacyTypeId(0, 2)}')`,
  );
  insert(
    `INSERT INTO service_prices (id, organization_id, service_id, vehicle_type_id, price_minor, is_active, effective_from, created_at) VALUES ('sp-bike', '${ORG_1}', 'svc-1', '${legacyTypeId(0, 0)}', 2000, 1, '2026-07-01 00:00:00', '${t}')`,
  );
  insert(
    `INSERT INTO service_prices (id, organization_id, service_id, vehicle_type_id, price_minor, is_active, effective_from, created_at) VALUES ('sp-suv-old', '${ORG_1}', 'svc-1', '${legacyTypeId(0, 3)}', 5000, 1, '2026-06-01 00:00:00', '${t}')`,
  );
  insert(
    `INSERT INTO service_prices (id, organization_id, service_id, vehicle_type_id, price_minor, is_active, effective_from, created_at) VALUES ('sp-sedan-new', '${ORG_1}', 'svc-1', '${legacyTypeId(0, 2)}', 5500, 1, '2026-08-01 00:00:00', '${t}')`,
  );
  insert(
    `INSERT INTO wash_jobs (id, organization_id, branch_id, job_reference, customer_id, vehicle_id, assigned_user_id, customer_name_snapshot, customer_phone_snapshot, vehicle_registration_snapshot, vehicle_type_name_snapshot, status, payment_status, subtotal_minor, total_amount_minor, paid_amount_minor, balance_minor, currency_code, created_by_user_id, created_at, updated_at, version) VALUES ('wj-1', '${ORG_1}', '${BRANCH_1}', 'REF-1', 'cust-1', 'veh-1', '${USER_1}', 'Customer 1', '+910000', 'KL01AA1000', 'MOTORBIKE', 'COMPLETED', 'PAID', 5000, 5000, 5000, 0, 'INR', '${USER_1}', '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO wash_jobs (id, organization_id, branch_id, job_reference, customer_id, vehicle_id, assigned_user_id, customer_name_snapshot, customer_phone_snapshot, vehicle_registration_snapshot, vehicle_type_name_snapshot, status, payment_status, subtotal_minor, total_amount_minor, paid_amount_minor, balance_minor, currency_code, created_by_user_id, created_at, updated_at, version) VALUES ('wj-2', '${ORG_2}', '${BRANCH_2}', 'REF-2', 'cust-2', 'veh-2', '${USER_2}', 'Customer 2', '+910001', 'KL02BB2000', 'SUV', 'COMPLETED', 'PAID', 5000, 5000, 5000, 0, 'INR', '${USER_2}', '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO wash_job_items (id, wash_job_id, item_kind, service_name_snapshot, quantity, unit_price_minor, line_subtotal_minor, line_total_minor, display_order, created_at) VALUES ('wji-1', 'wj-1', 'PRIMARY', 'Wash', 1, 5000, 5000, 5000, 0, '${t}')`,
  );
  insert(
    `INSERT INTO invoices (id, organization_id, branch_id, wash_job_id, invoice_number, revision_number, invoice_status, business_name_snapshot, customer_name_snapshot, customer_phone_snapshot, vehicle_registration_snapshot, subtotal_minor, discount_minor, taxable_amount_minor, tax_minor, total_minor, paid_minor, balance_minor, currency_code, payment_status_snapshot, invoice_snapshot_json, created_at) VALUES ('inv-1', '${ORG_1}', '${BRANCH_1}', 'wj-1', 'INV-001', 0, 'ISSUED', 'Test', 'Customer 1', '+910000', 'KL01AA1000', 5000, 0, 0, 0, 5000, 5000, 0, 'INR', 'PAID', '{}', '${t}')`,
  );
  insert(
    `INSERT INTO invoice_items (id, invoice_id, item_kind, item_name, quantity, unit_price_minor, subtotal_minor, total_minor, display_order) VALUES ('ii-1', 'inv-1', 'PRIMARY', 'Wash', 1, 5000, 5000, 5000, 0)`,
  );
  insert(
    `INSERT INTO payments (id, organization_id, branch_id, wash_job_id, payment_reference, transaction_type, amount_minor, payment_method, status, received_by_user_id, created_at) VALUES ('pmt-1', '${ORG_1}', '${BRANCH_1}', 'wj-1', 'PAY-001', 'PAYMENT', 5000, 'CASH', 'SUCCESS', '${USER_1}', '${t}')`,
  );
  insert(
    `INSERT INTO refunds (id, organization_id, branch_id, payment_id, wash_job_id, amount_minor, status, reason, approved_by_user_id, created_at) VALUES ('ref-1', '${ORG_1}', '${BRANCH_1}', 'pmt-1', 'wj-1', 1000, 'SUCCESS', 'Overcharge', '${USER_1}', '${t}')`,
  );
  insert(
    `INSERT INTO timer_events (id, wash_job_id, event_type, event_at, performed_by_user_id, created_at) VALUES ('te-1', 'wj-1', 'START', '${t}', '${USER_1}', '${t}')`,
  );
  insert(
    `INSERT INTO timer_events (id, wash_job_id, event_type, event_at, performed_by_user_id, created_at) VALUES ('te-2', 'wj-1', 'END', '${t}', '${USER_1}', '${t}')`,
  );
  insert(
    `INSERT INTO timer_adjustments (id, wash_job_id, adjustment_type, previous_value, new_value, reason, approved_by_user_id, created_at) VALUES ('ta-1', 'wj-1', 'START_TIME_CORRECTION', '30', '60', 'Manual fix', '${USER_1}', '${t}')`,
  );
  insert(
    `INSERT INTO vehicle_photos (id, organization_id, vehicle_id, customer_id, file_asset_id, photo_type, capture_source, created_at) VALUES ('vp-1', '${ORG_1}', 'veh-1', 'cust-1', 'fa-1', 'LIVE_BEFORE_WASH', 'CAMERA', '${t}')`,
  );
  insert(
    `INSERT INTO location_captures (id, organization_id, branch_id, wash_job_id, latitude, longitude, accuracy_meters, captured_at, captured_by_user_id, verification_status, created_at) VALUES ('lc-1', '${ORG_1}', '${BRANCH_1}', 'wj-1', 9.98, 76.3, 10, '${t}', '${USER_1}', 'AT_BUSINESS_LOCATION', '${t}')`,
  );
  insert(
    `INSERT INTO referral_codes (id, organization_id, customer_id, code, code_normalized, issued_at, created_at, updated_at) VALUES ('rc-1', '${ORG_1}', 'cust-1', 'REFCODE', 'refcode', '${t}', '${t}', '${t}')`,
  );
  insert(
    `INSERT INTO referral_redemptions (id, organization_id, referral_code_id, referring_customer_id, referred_customer_id, referred_wash_job_id, status, friend_discount_type_snapshot, friend_discount_value_snapshot, friend_discount_minor, reward_type_snapshot, reward_value_snapshot, created_by_user_id, created_at) VALUES ('rred-1', '${ORG_1}', 'rc-1', 'cust-1', 'cust-ref', 'wj-1', 'PENDING', 'FIXED', 500, 500, 'FIXED', 500, '${USER_1}', '${t}')`,
  );
  insert(
    `INSERT INTO referral_rewards (id, organization_id, customer_id, referral_redemption_id, status, original_amount_minor, remaining_amount_minor, created_at, updated_at, version) VALUES ('rr-1', '${ORG_1}', 'cust-1', 'rred-1', 'AVAILABLE', 500, 500, '${t}', '${t}', 1)`,
  );
  insert(
    `INSERT INTO referral_reward_transactions (id, referral_reward_id, customer_id, transaction_type, amount_minor, balance_after_minor, created_at) VALUES ('rrt-1', 'rr-1', 'cust-1', 'EARN', 500, 500, '${t}')`,
  );
}

export function readVehicleTypeRows(database) {
  return {
    couponLinks: database
      .prepare(
        "SELECT coupon_id, vehicle_type_id FROM coupon_eligible_vehicle_types",
      )
      .all(),
    servicePrices: database.prepare("SELECT * FROM service_prices").all(),
    vehicleTypes: database.prepare("SELECT * FROM vehicle_types").all(),
    vehicles: database
      .prepare("SELECT id, vehicle_type_id FROM vehicles")
      .all(),
  };
}
