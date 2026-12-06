import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import {
  analyzeMigrationState,
  buildBookkeepingRestoreStatements,
  buildReconciliationStatements,
  buildVehicleTypeMigrationStatements,
  classifyBookkeepingRestore,
  planVehicleTypeMigration,
  runMigrationChecks,
  verifyMigrationManifest,
} from "./migration-safety.mjs";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const MIGRATIONS_DIR = resolve(ROOT, "apps/api/migrations");
const LOCAL_STATE = process.env.WASHPRO_MIGRATION_LOCAL_STATE
  ? resolve(process.env.WASHPRO_MIGRATION_LOCAL_STATE)
  : resolve(ROOT, "apps/api/.wrangler/state");
const BACKUP_ROOT = process.env.WASHPRO_MIGRATION_BACKUP_ROOT
  ? resolve(process.env.WASHPRO_MIGRATION_BACKUP_ROOT)
  : resolve(ROOT, "migration-backups");

function latestManifestPath() {
  const pointer = resolve(BACKUP_ROOT, ".latest");
  if (!existsSync(pointer)) return undefined;
  const directory = readFileSync(pointer, "utf8").trim();
  return directory
    ? resolve(BACKUP_ROOT, directory, "migration-manifest.json")
    : undefined;
}
const PROTECTED_TABLES = [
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

function fail(message) {
  const error = new Error(message);
  error.expectExitCode = 2;
  throw error;
}

function parseArguments(argv) {
  const command = argv[0];
  if (!command) {
    throw new Error(
      "Usage: safety-cli.mjs <analyze|map-vehicle-types|reconcile|restore-bookkeeping> [--database <path>] [--execute] [--other-maps-to-four-wheeler] [--manifest <path>]",
    );
  }
  const options = {
    command,
    database: undefined,
    execute: false,
    manifest: undefined,
    otherMapsToFourWheeler: false,
  };
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--execute") options.execute = true;
    else if (argument === "--dry-run") options.execute = false;
    else if (argument === "--other-maps-to-four-wheeler")
      options.otherMapsToFourWheeler = true;
    else if (argument === "--database") {
      options.database = argv[++index];
      if (!options.database) throw new Error("--database requires a path.");
    } else if (argument === "--manifest") {
      options.manifest = argv[++index];
      if (!options.manifest) throw new Error("--manifest requires a path.");
    } else if (argument === "--remote") {
      throw new Error(
        "This tool never connects to a remote D1 database. Restore a copy locally first.",
      );
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
}

function locateLocalDatabase() {
  const directory = resolve(LOCAL_STATE, "v3/d1/miniflare-D1DatabaseObject");
  if (!existsSync(directory)) {
    throw new Error(
      `No local D1 state at ${directory}. Pass --database <path> to a restored copy.`,
    );
  }
  const candidates = readdirSync(directory)
    .filter((name) => name.endsWith(".sqlite") && name !== "metadata.sqlite")
    .map((name) => resolve(directory, name));
  if (candidates.length !== 1) {
    throw new Error(
      `Expected one local D1 database in ${directory}; found ${candidates.length}. Pass --database <path>.`,
    );
  }
  return candidates[0];
}

function readMigrationFiles() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => ({
      content: readFileSync(resolve(MIGRATIONS_DIR, name), "utf8"),
      name,
    }));
}

function openDatabase(path) {
  if (!existsSync(path)) throw new Error(`Database does not exist: ${path}`);
  const database = new DatabaseSync(path);
  database.exec("PRAGMA foreign_keys = ON;");
  return database;
}

function makeRunSql(database) {
  return (sql) => database.prepare(sql).all();
}

function readScalar(database, sql) {
  return Number(database.prepare(sql).get()?.value ?? 0);
}

function recordedMigrations(database) {
  const table = database
    .prepare(
      "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations';",
    )
    .get();
  if (Number(table.value) === 0) return [];
  return database
    .prepare("SELECT id, name, applied_at FROM d1_migrations ORDER BY id")
    .all();
}

function integrityState(database) {
  const integrityMessages = database
    .prepare("PRAGMA integrity_check")
    .all()
    .map((row) => row.integrity_check ?? Object.values(row)[0]);
  const foreignKeyViolations = database
    .prepare("PRAGMA foreign_key_check")
    .all();
  return { foreignKeyViolations, integrityMessages };
}

function analyze(database) {
  const { foreignKeyViolations, integrityMessages } = integrityState(database);
  return analyzeMigrationState({
    files: readMigrationFiles(),
    foreignKeyViolations,
    integrityMessages,
    recorded: recordedMigrations(database),
    runSql: makeRunSql(database),
  });
}

function tableCounts(database) {
  return Object.fromEntries(
    PROTECTED_TABLES.map((table) => [
      table,
      readScalar(database, `SELECT COUNT(*) AS value FROM "${table}";`),
    ]),
  );
}

function readMappingInput(database) {
  return {
    couponLinks: database
      .prepare(
        "SELECT coupon_id, vehicle_type_id FROM coupon_eligible_vehicle_types",
      )
      .all(),
    servicePrices: database
      .prepare(
        "SELECT id, service_id, vehicle_type_id, price_minor, is_active, effective_to, effective_from, created_at FROM service_prices",
      )
      .all(),
    vehicleTypes: database
      .prepare("SELECT id, organization_id, code FROM vehicle_types")
      .all(),
    vehicles: database
      .prepare("SELECT id, vehicle_type_id FROM vehicles")
      .all(),
  };
}

function summarizeMapping(plan) {
  return {
    affected: plan.affected,
    canonicalToInsert: plan.canonicalToInsert,
    collisions: plan.collisions,
    couponCollisions: plan.couponCollisions,
    couponLinksAffected: plan.couponLinksAffected,
    legacyTypes: plan.legacyTypes,
    losingPriceIds: plan.losingPriceIds,
    mapping: plan.mapping,
    organizations: plan.organizations,
  };
}

function executeStatements(database, statements) {
  database.exec("BEGIN;");
  try {
    for (const statement of statements) database.prepare(statement).run();
    database.exec("COMMIT;");
  } catch (error) {
    database.exec("ROLLBACK;");
    throw error;
  }
}

function commandAnalyze(options) {
  const database = openDatabase(options.database ?? locateLocalDatabase());
  try {
    const analysis = analyze(database);
    const summary = {
      failedChecks: analysis.failedChecks,
      foreignKeyViolations: analysis.foreignKeyViolations,
      integrityOk: analysis.integrityOk,
      missing: analysis.missing,
      pending: analysis.pending,
      problems: analysis.problems,
      recordedCount: analysis.recorded.length,
      status: analysis.status,
      unexpected: analysis.unexpected,
      unproven: analysis.unproven,
    };
    process.stdout.write(
      `Migration state analysis (${options.database ?? "local D1"})\n${JSON.stringify(summary, null, 2)}\n`,
    );
    if (analysis.status !== "safe") {
      process.exitCode = 2;
    }
    return summary;
  } finally {
    database.close();
  }
}

function commandMapVehicleTypes(options) {
  const database = openDatabase(options.database ?? locateLocalDatabase());
  try {
    const before = tableCounts(database);
    let plan;
    try {
      plan = planVehicleTypeMigration(readMappingInput(database), {
        otherMapsToFourWheeler: options.otherMapsToFourWheeler,
      });
    } catch (error) {
      if (error.code === "OTHER_MAPPING_REQUIRED") {
        fail(error.message);
      }
      throw error;
    }
    const statements = buildVehicleTypeMigrationStatements(plan);
    const summary = {
      apply: options.execute,
      before,
      plan: summarizeMapping(plan),
      statementCount: statements.length,
    };
    if (!options.execute) {
      process.stdout.write(
        `Vehicle type mapping plan (dry run; no rows changed)\n${JSON.stringify(summary, null, 2)}\n`,
      );
      return summary;
    }
    executeStatements(database, statements);
    const after = tableCounts(database);
    const { foreignKeyViolations } = integrityState(database);
    const remainingLegacy = database
      .prepare(
        "SELECT code FROM vehicle_types WHERE code IN ('MOTORBIKE','HATCHBACK','SEDAN','SUV','MUV','VAN','PICKUP','COMMERCIAL','OTHER') ORDER BY code",
      )
      .all()
      .map((row) => row.code);
    const countChanges = Object.keys(before).filter(
      (table) => before[table] !== after[table],
    );
    const result = {
      after,
      apply: true,
      before,
      countChanges,
      foreignKeyViolations: foreignKeyViolations.length,
      remainingLegacy,
      statementCount: statements.length,
    };
    process.stdout.write(
      `Vehicle type mapping applied\n${JSON.stringify(result, null, 2)}\n`,
    );
    if (
      foreignKeyViolations.length > 0 ||
      remainingLegacy.length > 0 ||
      countChanges.length > 0
    ) {
      fail(
        "Post-apply verification failed. Inspect the output; do not continue.",
      );
    }
    return result;
  } finally {
    database.close();
  }
}

function commandReconcile(options) {
  const database = openDatabase(options.database ?? locateLocalDatabase());
  try {
    const analysis = analyze(database);
    if (analysis.status !== "safe") {
      process.stdout.write(
        `Reconciliation refused: state is ${analysis.status}.\n${JSON.stringify(
          { failedChecks: analysis.failedChecks, problems: analysis.problems },
          null,
          2,
        )}\n`,
      );
      process.exitCode = 2;
      return;
    }
    const statements = buildReconciliationStatements(analysis);
    if (analysis.pending.length === 0) {
      process.stdout.write(
        "Reconciliation not required; bookkeeping is complete.\n",
      );
      return;
    }
    if (!options.execute) {
      process.stdout.write(
        `Reconciliation plan (dry run; no rows changed)\n${JSON.stringify({ pending: analysis.pending, statementCount: statements.length }, null, 2)}\n`,
      );
      return;
    }
    executeStatements(database, statements);
    const after = analyze(database);
    process.stdout.write(
      `Reconciliation applied\n${JSON.stringify(
        {
          pending: after.pending,
          recordedCount: after.recorded.length,
          status: after.status,
        },
        null,
        2,
      )}\n`,
    );
    if (after.status !== "safe" || after.pending.length > 0) {
      fail("Post-reconciliation analysis is not safe.");
    }
  } finally {
    database.close();
  }
}

function commandRestoreBookkeeping(options) {
  const manifestPath = options.manifest ?? latestManifestPath();
  if (!manifestPath || !existsSync(manifestPath)) {
    throw new Error(
      `Migration manifest not found: ${manifestPath ?? resolve(BACKUP_ROOT, ".latest", "migration-manifest.json")}. Run the backup command or pass --manifest.`,
    );
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const verification = verifyMigrationManifest(manifest);
  if (!verification.ok) {
    fail(`Manifest rejected: ${verification.errors.join(" ")}`);
  }
  const database = openDatabase(options.database ?? locateLocalDatabase());
  try {
    const target = recordedMigrations(database);
    const classification = classifyBookkeepingRestore({
      manifest,
      targetRecorded: target,
    });
    if (classification.action === "refuse") {
      process.stdout.write(
        `Bookkeeping restore refused: ${classification.reason}\n`,
      );
      process.exitCode = 2;
      return;
    }
    const probes = runMigrationChecks({
      migrationNames: manifest.appliedMigrations.map((row) => row.name),
      runSql: makeRunSql(database),
    }).filter((check) => !check.passed);
    if (probes.length > 0) {
      process.stdout.write(
        `Bookkeeping restore refused: ${probes.length} schema/data invariant(s) do not match the manifest.\n${JSON.stringify(
          probes,
          null,
          2,
        )}\n`,
      );
      process.exitCode = 2;
      return;
    }
    const statements = buildBookkeepingRestoreStatements(
      manifest.appliedMigrations,
    ).slice(target.length);
    if (statements.length === 0) {
      process.stdout.write(
        "Bookkeeping restore not required; target already matches the manifest.\n",
      );
      return;
    }
    if (!options.execute) {
      process.stdout.write(
        `Bookkeeping restore plan (dry run; no rows changed)\n${JSON.stringify({ action: classification.action, missing: classification.missing, statementCount: statements.length }, null, 2)}\n`,
      );
      return;
    }
    executeStatements(database, statements);
    const after = recordedMigrations(database);
    const result = classifyBookkeepingRestore({
      manifest,
      targetRecorded: after,
    });
    process.stdout.write(
      `Bookkeeping restored\n${JSON.stringify({ action: result.action, recordedCount: after.length }, null, 2)}\n`,
    );
    if (result.action !== "complete") {
      fail("Post-restore bookkeeping verification failed.");
    }
  } finally {
    database.close();
  }
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.command === "analyze") return commandAnalyze(options);
  if (options.command === "map-vehicle-types")
    return commandMapVehicleTypes(options);
  if (options.command === "reconcile") return commandReconcile(options);
  if (options.command === "restore-bookkeeping")
    return commandRestoreBookkeeping(options);
  throw new Error(`Unknown command: ${options.command}`);
}

try {
  main();
} catch (error) {
  console.error(`Migration safety tool failed: ${error.message}`);
  process.exitCode = error.expectExitCode ?? 1;
}
