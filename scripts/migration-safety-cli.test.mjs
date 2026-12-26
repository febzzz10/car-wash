import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { after, test } from "node:test";

import {
  buildMigrationManifest,
  buildVehicleTypeMigrationStatements,
  planVehicleTypeMigration,
} from "../tools/cloudflare-migration/migration-safety.mjs";
import {
  PROTECTED_TABLES,
  ROOT,
  createScratchDatabase,
  migrationFiles,
  readVehicleTypeRows,
  seedLegacyFixture,
  tableSnapshot,
} from "./migration-safety-fixtures.mjs";

const SAFETY_CLI = resolve(ROOT, "tools/cloudflare-migration/safety-cli.mjs");
const CLOUDFLARE_CLI = resolve(ROOT, "tools/cloudflare-migration/cli.mjs");
const TEMP_ROOT = mkdtempSync(join(tmpdir(), "washpro-migration-cli-"));

after(() => rmSync(TEMP_ROOT, { force: true, recursive: true }));

function runNode(script, args, options = {}) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true,
    ...options,
  });
  if (result.error) throw result.error;
  return result;
}

function runSafety(args, options) {
  return runNode(SAFETY_CLI, args, options);
}

function parseOutputJson(output) {
  const start = output.indexOf("{");
  assert.notEqual(start, -1, `No JSON object in output:\n${output}`);
  return JSON.parse(output.slice(start));
}

function scalar(database, sql) {
  return database.prepare(sql).get().n;
}

test("map-vehicle-types CLI is dry-run by default and preserves financial rows", () => {
  const databasePath = join(TEMP_ROOT, "map-cli.sqlite");
  const database = createScratchDatabase(databasePath);
  let before;
  try {
    seedLegacyFixture(database);
    before = tableSnapshot(database, PROTECTED_TABLES);
  } finally {
    database.close();
  }

  const refused = runSafety(["map-vehicle-types", "--database", databasePath]);
  assert.equal(refused.status, 2);
  assert.match(`${refused.stdout}\n${refused.stderr}`, /OTHER/);

  const dryRun = runSafety([
    "map-vehicle-types",
    "--database",
    databasePath,
    "--other-maps-to-four-wheeler",
  ]);
  assert.equal(dryRun.status, 0, dryRun.stderr);
  const dryPlan = parseOutputJson(dryRun.stdout);
  assert.equal(dryPlan.apply, false);
  assert.equal(dryPlan.plan.collisions.length, 1);

  const unchanged = new DatabaseSync(databasePath);
  try {
    assert.equal(
      scalar(
        unchanged,
        "SELECT COUNT(*) AS n FROM vehicle_types WHERE code IN ('MOTORBIKE','HATCHBACK','SEDAN','SUV','MUV','VAN','PICKUP','COMMERCIAL','OTHER')",
      ),
      18,
    );
  } finally {
    unchanged.close();
  }

  const executed = runSafety([
    "map-vehicle-types",
    "--database",
    databasePath,
    "--other-maps-to-four-wheeler",
    "--execute",
  ]);
  assert.equal(executed.status, 0, executed.stderr);
  const executedPlan = parseOutputJson(executed.stdout);
  assert.equal(executedPlan.apply, true);
  assert.deepEqual(executedPlan.remainingLegacy, []);
  assert.equal(executedPlan.foreignKeyViolations, 0);
  assert.deepEqual(executedPlan.countChanges, []);

  const after = new DatabaseSync(databasePath);
  try {
    assert.equal(
      scalar(
        after,
        "SELECT COUNT(*) AS n FROM vehicle_types WHERE code IN ('MOTORBIKE','HATCHBACK','SEDAN','SUV','MUV','VAN','PICKUP','COMMERCIAL','OTHER')",
      ),
      0,
    );
    assert.deepEqual(
      tableSnapshot(
        after,
        PROTECTED_TABLES.filter((table) => table !== "vehicles"),
      ),
      Object.fromEntries(
        Object.entries(before).filter(([table]) => table !== "vehicles"),
      ),
    );
    assert.equal(
      after.prepare("PRAGMA foreign_key_check").all().length,
      0,
      "mapping must not leave foreign key violations",
    );
  } finally {
    after.close();
  }
});

test("backup, data-only restore, bookkeeping restore and analysis work end to end", () => {
  const projectRoot = join(TEMP_ROOT, "project");
  mkdirSync(projectRoot, { recursive: true });
  cpSync(
    resolve(ROOT, "apps/api/wrangler.jsonc"),
    join(projectRoot, "wrangler.jsonc"),
  );
  const stateRoot = join(projectRoot, ".wrangler/state");
  cpSync(resolve(ROOT, ".tmp/audit-clean-d1"), stateRoot, { recursive: true });
  const d1Directory = join(stateRoot, "v3/d1/miniflare-D1DatabaseObject");
  const databaseFile = readdirSync(d1Directory).find(
    (name) => name.endsWith(".sqlite") && name !== "metadata.sqlite",
  );
  assert.ok(databaseFile, "copied local D1 database not found");

  const source = new DatabaseSync(join(d1Directory, databaseFile));
  const allMigrations = migrationFiles();
  let sourceSnapshot;
  try {
    const existingNames = new Set(
      source
        .prepare("SELECT name FROM d1_migrations")
        .all()
        .map((row) => row.name),
    );
    for (const file of allMigrations) {
      if (!existingNames.has(file.name)) {
        source.exec(file.content);
        source
          .prepare("INSERT INTO d1_migrations (name) VALUES (?)")
          .run(file.name);
      }
    }
    assert.equal(
      scalar(source, "SELECT COUNT(*) AS n FROM d1_migrations"),
      allMigrations.length,
      "fixture source must already record all migrations",
    );
    seedLegacyFixture(source);
    const plan = planVehicleTypeMigration(readVehicleTypeRows(source), {
      otherMapsToFourWheeler: true,
    });
    source.exec("BEGIN;");
    for (const statement of buildVehicleTypeMigrationStatements(plan)) {
      source.prepare(statement).run();
    }
    source.exec("COMMIT;");
    sourceSnapshot = tableSnapshot(source, PROTECTED_TABLES);
  } finally {
    source.close();
  }

  const backupRoot = join(TEMP_ROOT, "backups");
  const backup = runNode(CLOUDFLARE_CLI, ["backup"], {
    env: {
      ...process.env,
      WASHPRO_MIGRATION_BACKUP_ROOT: backupRoot,
      WASHPRO_MIGRATION_LOCAL_STATE: stateRoot,
      WASHPRO_MIGRATION_WRANGLER_CWD: projectRoot,
    },
  });
  assert.equal(backup.status, 0, `${backup.stdout}\n${backup.stderr}`);

  const backupDirectory = join(
    backupRoot,
    readFileSync(join(backupRoot, ".latest"), "utf8").trim(),
  );
  const manifestPath = join(backupDirectory, "migration-manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.appliedMigrations.length, allMigrations.length);
  assert.equal(
    readFileSync(
      join(backupDirectory, "washpro-migration-bookkeeping.sql"),
      "utf8",
    )
      .split("\n")
      .filter((line) => line.startsWith("INSERT INTO d1_migrations")).length,
    allMigrations.length,
  );
  const report = JSON.parse(
    readFileSync(join(backupDirectory, "backup-report.json"), "utf8"),
  );
  assert.equal(report.migrationBookkeeping.state.status, "safe");
  assert.equal(report.migrationBookkeeping.manifestOk, true);

  const restoredPath = join(TEMP_ROOT, "restored.sqlite");
  const restored = new DatabaseSync(restoredPath);
  try {
    restored.exec("PRAGMA foreign_keys = OFF;");
    for (const file of migrationFiles()) restored.exec(file.content);
    restored.exec(
      "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);",
    );
    restored.exec(
      readFileSync(join(backupDirectory, "washpro-selected-data.sql"), "utf8"),
    );
    restored.exec("PRAGMA foreign_keys = ON;");
    assert.equal(restored.prepare("PRAGMA foreign_key_check").all().length, 0);
    assert.equal(
      scalar(restored, "SELECT COUNT(*) AS n FROM d1_migrations"),
      0,
      "data-only import must not restore bookkeeping",
    );
    assert.deepEqual(tableSnapshot(restored, PROTECTED_TABLES), sourceSnapshot);
  } finally {
    restored.close();
  }

  const unproven = runSafety(["analyze", "--database", restoredPath]);
  assert.equal(unproven.status, 2);
  assert.match(unproven.stdout, /0001_foundation\.sql/);

  const restoredBookkeeping = runSafety([
    "restore-bookkeeping",
    "--database",
    restoredPath,
    "--manifest",
    manifestPath,
    "--execute",
  ]);
  assert.equal(
    restoredBookkeeping.status,
    0,
    `${restoredBookkeeping.stdout}\n${restoredBookkeeping.stderr}`,
  );
  assert.match(restoredBookkeeping.stdout, /Bookkeeping restored/);

  const safe = runSafety(["analyze", "--database", restoredPath]);
  assert.equal(safe.status, 0, safe.stdout);
  const summary = parseOutputJson(safe.stdout);
  assert.equal(summary.status, "safe");
  assert.deepEqual(summary.pending, []);
  assert.equal(summary.recordedCount, allMigrations.length);
});

test("analyze exits nonzero when recorded bookkeeping hides a failed invariant", () => {
  const databasePath = join(TEMP_ROOT, "unsafe.sqlite");
  const database = createScratchDatabase(databasePath);
  try {
    seedLegacyFixture(database);
  } finally {
    database.close();
  }

  const result = runSafety(["analyze", "--database", databasePath]);
  assert.equal(result.status, 2);
  const summary = parseOutputJson(result.stdout);
  assert.equal(summary.status, "unsafe");
  assert.deepEqual(summary.pending, []);
  assert.ok(
    summary.failedChecks.some(
      (check) => check.id === "legacy-vehicle-types-removed",
    ),
  );
});

test("restore-bookkeeping refuses a middle gap in migration history", () => {
  const databasePath = join(TEMP_ROOT, "gap.sqlite");
  const database = createScratchDatabase(databasePath);
  let manifest;
  try {
    manifest = buildMigrationManifest({
      appliedMigrations: database
        .prepare("SELECT id, name, applied_at FROM d1_migrations ORDER BY id")
        .all(),
      files: migrationFiles(),
    });
    database.exec(
      "DELETE FROM d1_migrations WHERE name = '0011_consolidate_vehicle_types.sql';",
    );
  } finally {
    database.close();
  }
  const manifestPath = join(TEMP_ROOT, "gap-manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest));

  const result = runSafety([
    "restore-bookkeeping",
    "--database",
    databasePath,
    "--manifest",
    manifestPath,
    "--execute",
  ]);
  assert.equal(result.status, 2);
  assert.match(result.stdout, /refused/i);
});
