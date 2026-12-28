import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { selectMigrationTables } from "../tools/cloudflare-migration/lib.mjs";
import {
  OTHER_MAPPING_REQUIRED,
  buildBookkeepingRestoreStatements,
  buildMigrationManifest,
  buildReconciliationStatements,
  buildVehicleTypeMigrationStatements,
  classifyBookkeepingRestore,
  planVehicleTypeMigration,
  runMigrationChecks,
  verifyMigrationManifest,
} from "../tools/cloudflare-migration/migration-safety.mjs";
import {
  PROTECTED_TABLES,
  analyze,
  createScratchDatabase,
  integrity,
  migrationFiles,
  readVehicleTypeRows,
  runSql,
  seedLegacyFixture,
  tableSnapshot,
} from "./migration-safety-fixtures.mjs";

const TEMP_ROOT = mkdtempSync(join(tmpdir(), "washpro-migration-safety-"));

after(() => rmSync(TEMP_ROOT, { force: true, recursive: true }));

function scratchDatabase(label) {
  return createScratchDatabase(join(TEMP_ROOT, `${label}.sqlite`));
}

test("fresh scratch database applies migrations 0001-0023 and has no legacy types", () => {
  const database = scratchDatabase("fresh");
  try {
    const recorded = database
      .prepare("SELECT name FROM d1_migrations ORDER BY id")
      .all()
      .map((row) => row.name);
    assert.equal(recorded.length, 23);
    assert.equal(recorded[0], "0001_foundation.sql");
    assert.equal(recorded.at(-1), "0023_file_assets_storage_index.sql");
    assert.equal(
      database.prepare("SELECT COUNT(*) AS n FROM vehicle_types").get().n,
      0,
    );
    assert.equal(integrity(database).foreignKeyViolations.length, 0);
    const triggerNames = new Set(
      database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")
        .all()
        .map((row) => row.name),
    );
    for (const name of [
      "tr_invoices_issued_no_update",
      "tr_invoices_no_delete",
      "tr_invoice_items_no_update",
      "tr_invoice_items_no_delete",
      "tr_payments_no_delete",
      "tr_payments_no_update",
      "tr_refunds_no_delete",
      "tr_refunds_no_update",
    ]) {
      assert.ok(triggerNames.has(name), `${name} missing`);
    }
    assert.equal(analyze(database).status, "safe");
  } finally {
    database.close();
  }
});

test("legacy fixtures map without changing operational or financial rows", () => {
  const database = scratchDatabase("mapping");
  try {
    seedLegacyFixture(database);
    const before = tableSnapshot(database, PROTECTED_TABLES);
    const beforeCounts = Object.fromEntries(
      Object.entries(before).map(([table, value]) => [table, value.count]),
    );

    assert.throws(
      () => planVehicleTypeMigration(readVehicleTypeRows(database)),
      (error) => error.code === OTHER_MAPPING_REQUIRED,
    );
    const plan = planVehicleTypeMigration(readVehicleTypeRows(database), {
      otherMapsToFourWheeler: true,
    });
    assert.equal(plan.mapping.MOTORBIKE, "TWO_WHEELER");
    assert.equal(plan.mapping.SUV, "FOUR_WHEELER");
    assert.equal(plan.mapping.OTHER, "FOUR_WHEELER");
    assert.equal(plan.legacyTypes.length, 18);
    assert.equal(plan.affected.MOTORBIKE.vehicles, 1);
    assert.equal(plan.affected.SUV.vehicles, 1);
    assert.equal(plan.collisions.length, 1);
    assert.equal(plan.collisions[0].canonicalCode, "FOUR_WHEELER");
    assert.equal(plan.collisions[0].winnerId, "sp-sedan-new");
    assert.deepEqual(plan.collisions[0].loserIds, ["sp-suv-old"]);
    assert.ok(plan.couponCollisions.length >= 1);

    const statements = buildVehicleTypeMigrationStatements(plan);
    database.exec("BEGIN;");
    for (const statement of statements) database.prepare(statement).run();
    database.exec("COMMIT;");

    const after = tableSnapshot(database, PROTECTED_TABLES);
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(after).map(([table, value]) => [table, value.count]),
      ),
      beforeCounts,
    );
    for (const table of [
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
      "referral_reward_transactions",
    ]) {
      assert.equal(after[table].fingerprint, before[table].fingerprint, table);
    }

    const codesByOrg = database
      .prepare(
        "SELECT organization_id, code, COUNT(*) AS n FROM vehicle_types GROUP BY organization_id, code ORDER BY organization_id, code",
      )
      .all();
    assert.equal(codesByOrg.length, 6);
    assert.deepEqual([...new Set(codesByOrg.map((row) => row.code))].sort(), [
      "FOUR_WHEELER",
      "THREE_WHEELER",
      "TWO_WHEELER",
    ]);
    assert.equal(
      database
        .prepare(
          "SELECT COUNT(*) AS n FROM vehicle_types WHERE code IN ('MOTORBIKE','HATCHBACK','SEDAN','SUV','MUV','VAN','PICKUP','COMMERCIAL','OTHER')",
        )
        .get().n,
      0,
    );

    const vehicles = database
      .prepare(
        "SELECT v.id, vt.code FROM vehicles v JOIN vehicle_types vt ON vt.id = v.vehicle_type_id ORDER BY v.id",
      )
      .all()
      .map((row) => ({ code: row.code, id: row.id }));
    assert.deepEqual(vehicles, [
      { code: "TWO_WHEELER", id: "veh-1" },
      { code: "FOUR_WHEELER", id: "veh-2" },
    ]);

    const activePrices = database
      .prepare(
        "SELECT vt.code, sp.price_minor FROM service_prices sp JOIN vehicle_types vt ON vt.id = sp.vehicle_type_id WHERE sp.is_active = 1 AND sp.effective_to IS NULL ORDER BY vt.code",
      )
      .all()
      .map((row) => ({ code: row.code, price_minor: row.price_minor }));
    assert.deepEqual(
      activePrices.sort((left, right) => left.code.localeCompare(right.code)),
      [
        { code: "FOUR_WHEELER", price_minor: 5500 },
        { code: "TWO_WHEELER", price_minor: 2000 },
      ],
    );
    assert.equal(
      database.prepare("SELECT COUNT(*) AS n FROM service_prices").get().n,
      3,
    );
    assert.equal(
      database
        .prepare("SELECT is_active FROM service_prices WHERE id = 'sp-suv-old'")
        .get().is_active,
      0,
    );

    const couponLinks = database
      .prepare(
        "SELECT vt.code FROM coupon_eligible_vehicle_types c JOIN vehicle_types vt ON vt.id = c.vehicle_type_id ORDER BY vt.code",
      )
      .all()
      .map((row) => row.code);
    assert.deepEqual(couponLinks, ["FOUR_WHEELER", "TWO_WHEELER"]);

    assert.equal(integrity(database).foreignKeyViolations.length, 0);
    assert.equal(analyze(database).status, "safe");
  } finally {
    database.close();
  }
});

test("OTHER mapping is refused unless explicitly supplied", () => {
  const input = {
    couponLinks: [],
    servicePrices: [],
    vehicleTypes: [{ code: "OTHER", id: "vt-other", organization_id: "org-1" }],
    vehicles: [{ id: "veh-1", vehicle_type_id: "vt-other" }],
  };
  assert.throws(
    () => planVehicleTypeMigration(input),
    (error) => error.code === OTHER_MAPPING_REQUIRED,
  );
  const plan = planVehicleTypeMigration(input, {
    otherMapsToFourWheeler: true,
  });
  assert.equal(plan.mapping.OTHER, "FOUR_WHEELER");
  assert.throws(
    () =>
      planVehicleTypeMigration({
        ...input,
        vehicleTypes: [
          { code: "SPACESHIP", id: "vt-x", organization_id: "org-1" },
        ],
        vehicles: [],
      }),
    /Unknown vehicle type code/,
  );
});

test("immutability triggers reject invoice, item, payment and refund mutations", () => {
  const database = scratchDatabase("triggers");
  try {
    seedLegacyFixture(database);
    const attempt = (sql) =>
      assert.throws(() => database.prepare(sql).run(), /immutable|append-only/);
    attempt("UPDATE invoices SET total_minor = 1 WHERE id = 'inv-1'");
    attempt("DELETE FROM invoices WHERE id = 'inv-1'");
    attempt("UPDATE invoice_items SET total_minor = 1 WHERE id = 'ii-1'");
    attempt("DELETE FROM invoice_items WHERE id = 'ii-1'");
    attempt("UPDATE payments SET amount_minor = 1 WHERE id = 'pmt-1'");
    attempt("DELETE FROM payments WHERE id = 'pmt-1'");
    attempt("UPDATE refunds SET amount_minor = 1 WHERE id = 'ref-1'");
    attempt("DELETE FROM refunds WHERE id = 'ref-1'");

    const definitions = Object.fromEntries(
      database
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN ('tr_invoices_issued_no_update','tr_invoices_no_delete','tr_invoice_items_no_update','tr_invoice_items_no_delete','tr_payments_no_update','tr_payments_no_delete','tr_refunds_no_update','tr_refunds_no_delete')",
        )
        .all()
        .map((row) => [row.name, row.sql]),
    );
    for (const name of [
      "tr_invoices_issued_no_update",
      "tr_invoices_no_delete",
      "tr_invoice_items_no_update",
      "tr_invoice_items_no_delete",
      "tr_payments_no_update",
      "tr_payments_no_delete",
      "tr_refunds_no_update",
      "tr_refunds_no_delete",
    ]) {
      assert.match(definitions[name] ?? "", /BEFORE (UPDATE|DELETE)/);
    }
    assert.match(
      definitions.tr_invoices_issued_no_update,
      /ISSUED|invoice_status/,
    );
  } finally {
    database.close();
  }
});

test("reconciliation is idempotent on a proven tail and refuses ambiguous gaps", () => {
  const database = scratchDatabase("reconcile");
  try {
    database.exec(
      "DELETE FROM d1_migrations WHERE name IN ('0020_employee_codes.sql','0021_wash_cards.sql','0022_session_login_location.sql','0023_file_assets_storage_index.sql');",
    );
    const before = analyze(database);
    assert.equal(before.status, "safe");
    assert.deepEqual(before.pending, [
      "0020_employee_codes.sql",
      "0021_wash_cards.sql",
      "0022_session_login_location.sql",
      "0023_file_assets_storage_index.sql",
    ]);
    for (const statement of buildReconciliationStatements(before)) {
      database.prepare(statement).run();
    }
    const after = analyze(database);
    assert.equal(after.status, "safe");
    assert.deepEqual(after.pending, []);
    assert.deepEqual(buildReconciliationStatements(after), []);

    database.exec(
      "DELETE FROM d1_migrations WHERE name = '0011_consolidate_vehicle_types.sql';",
    );
    const gap = analyze(database);
    assert.equal(gap.status, "unsafe");
    assert.throws(
      () => buildReconciliationStatements(gap),
      /Refusing reconciliation/,
    );

    database.exec("DELETE FROM d1_migrations;");
    const empty = analyze(database);
    assert.notEqual(empty.status, "safe");
    assert.ok(empty.unproven.includes("0001_foundation.sql"));
    assert.throws(
      () => buildReconciliationStatements(empty),
      /Refusing reconciliation/,
    );

    const ambiguous = scratchDatabase("ambiguous");
    try {
      ambiguous.exec(
        "INSERT INTO d1_migrations (name) VALUES ('0099_unknown.sql');",
      );
      const state = analyze(ambiguous);
      assert.notEqual(state.status, "safe");
      assert.deepEqual(state.unexpected, ["0099_unknown.sql"]);
      assert.throws(
        () => buildReconciliationStatements(state),
        /Refusing reconciliation/,
      );
    } finally {
      ambiguous.close();
    }
  } finally {
    database.close();
  }
});

test("backup manifest restores bookkeeping and protects data hashes", () => {
  const database = scratchDatabase("restore");
  try {
    seedLegacyFixture(database);
    const before = tableSnapshot(database, PROTECTED_TABLES);
    const applied = database
      .prepare("SELECT id, name, applied_at FROM d1_migrations ORDER BY id")
      .all();
    const manifest = buildMigrationManifest({
      appliedMigrations: applied,
      files: migrationFiles(),
    });
    assert.equal(verifyMigrationManifest(manifest).ok, true);

    database.exec("DELETE FROM d1_migrations;");
    const tampered = analyze(database);
    assert.notEqual(tampered.status, "safe");
    assert.ok(tampered.pending.includes("0001_foundation.sql"));

    const prefix = applied.slice(0, -2);
    assert.equal(
      classifyBookkeepingRestore({
        manifest,
        targetRecorded: prefix,
      }).action,
      "restore",
    );
    assert.equal(
      classifyBookkeepingRestore({
        manifest,
        targetRecorded: [
          ...applied,
          { id: 99, name: "0099_unexpected.sql", applied_at: "2026-01-01" },
        ],
      }).action,
      "refuse",
    );

    for (const statement of buildBookkeepingRestoreStatements(applied)) {
      database.prepare(statement).run();
    }
    assert.equal(
      classifyBookkeepingRestore({
        manifest,
        targetRecorded: database
          .prepare("SELECT id, name, applied_at FROM d1_migrations ORDER BY id")
          .all(),
      }).action,
      "complete",
    );
    const restored = analyze(database);
    assert.deepEqual(restored.pending, []);
    assert.equal(restored.recorded.length, applied.length);
    const after = tableSnapshot(database, PROTECTED_TABLES);
    assert.deepEqual(after, before);

    const failed = runMigrationChecks({
      migrationNames: ["0011_consolidate_vehicle_types.sql"],
      runSql: runSql(database),
    });
    assert.ok(
      failed.some(
        (check) => !check.passed && check.id === "legacy-vehicle-types-removed",
      ),
      "legacy fixture must still fail the 0011 legacy check",
    );
  } finally {
    database.close();
  }
});

test("analysis never treats filenames alone as proof of applied effects", () => {
  const database = scratchDatabase("proofless");
  try {
    seedLegacyFixture(database);
    database.exec("DELETE FROM d1_migrations;");
    const analysis = analyze(database);
    assert.notEqual(analysis.status, "safe");
    assert.ok(
      analysis.failedChecks.some(
        (check) =>
          check.migration === "0011_consolidate_vehicle_types.sql" &&
          check.id === "legacy-vehicle-types-removed",
      ),
    );
  } finally {
    database.close();
  }
});

test("import order still excludes migration bookkeeping from data-only SQL", () => {
  const tables = [
    "d1_migrations",
    "organizations",
    "payments",
    "schema_migrations",
    "wash_jobs",
  ];
  assert.deepEqual(selectMigrationTables(tables), [
    "organizations",
    "payments",
    "wash_jobs",
  ]);
});
