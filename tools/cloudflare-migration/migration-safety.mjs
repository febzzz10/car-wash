import { createHash } from "node:crypto";

export const CANONICAL_VEHICLE_TYPE_CODES = [
  "TWO_WHEELER",
  "THREE_WHEELER",
  "FOUR_WHEELER",
];

export const CANONICAL_VEHICLE_TYPE_NAMES = {
  TWO_WHEELER: "Two Wheeler",
  THREE_WHEELER: "Three Wheeler",
  FOUR_WHEELER: "Four Wheeler",
};

export const LEGACY_VEHICLE_TYPE_CODES = [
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

export const DEFAULT_LEGACY_VEHICLE_TYPE_MAP = {
  MOTORBIKE: "TWO_WHEELER",
  HATCHBACK: "FOUR_WHEELER",
  SEDAN: "FOUR_WHEELER",
  SUV: "FOUR_WHEELER",
  MUV: "FOUR_WHEELER",
  VAN: "FOUR_WHEELER",
  PICKUP: "FOUR_WHEELER",
  COMMERCIAL: "FOUR_WHEELER",
};

export const OTHER_MAPPING_REQUIRED = "OTHER_MAPPING_REQUIRED";

export function assertKnownLegacyVehicleTypeCodes(codes) {
  const known = new Set([
    ...LEGACY_VEHICLE_TYPE_CODES,
    ...CANONICAL_VEHICLE_TYPE_CODES,
  ]);
  const unknown = [...new Set(codes)].filter((code) => !known.has(code));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown vehicle type code(s): ${unknown.join(", ")}. Refusing to guess.`,
    );
  }
}

export function resolveLegacyVehicleTypeMappings(
  codes,
  { otherMapsToFourWheeler = false } = {},
) {
  assertKnownLegacyVehicleTypeCodes(codes);
  const present = [...new Set(codes)];
  if (present.includes("OTHER") && !otherMapsToFourWheeler) {
    const error = new Error(
      "Legacy code OTHER requires the explicit --other-maps-to-four-wheeler option.",
    );
    error.code = OTHER_MAPPING_REQUIRED;
    throw error;
  }
  return Object.fromEntries(
    present
      .filter((code) => LEGACY_VEHICLE_TYPE_CODES.includes(code))
      .map((code) => [
        code,
        code === "OTHER"
          ? "FOUR_WHEELER"
          : DEFAULT_LEGACY_VEHICLE_TYPE_MAP[code],
      ]),
  );
}

function quoteSqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function compareDescending(left, right) {
  return String(right).localeCompare(String(left));
}

function servicePriceWinner(rows) {
  return [...rows].sort(
    (left, right) =>
      compareDescending(left.effective_from, right.effective_from) ||
      compareDescending(left.created_at, right.created_at) ||
      compareDescending(left.id, right.id),
  )[0];
}

export function planVehicleTypeMigration(
  { couponLinks = [], servicePrices = [], vehicleTypes = [], vehicles = [] },
  { otherMapsToFourWheeler = false } = {},
) {
  const typeById = new Map(vehicleTypes.map((type) => [type.id, type]));
  const presentCodes = [
    ...new Set(vehicleTypes.map((type) => type.code)),
  ].sort();
  const mapping = resolveLegacyVehicleTypeMappings(presentCodes, {
    otherMapsToFourWheeler,
  });
  const legacyTypes = vehicleTypes.filter((type) =>
    LEGACY_VEHICLE_TYPE_CODES.includes(type.code),
  );
  const legacyIds = new Set(legacyTypes.map((type) => type.id));
  const mappedCodeByTypeId = new Map(
    legacyTypes.map((type) => [type.id, mapping[type.code]]),
  );

  const organizations = [
    ...new Set(vehicleTypes.map((type) => type.organization_id)),
  ].sort();
  const canonicalToInsert = [];
  for (const organizationId of organizations) {
    const existing = new Set(
      vehicleTypes
        .filter((type) => type.organization_id === organizationId)
        .map((type) => type.code),
    );
    for (const code of CANONICAL_VEHICLE_TYPE_CODES) {
      if (!existing.has(code)) {
        canonicalToInsert.push({ code, organizationId });
      }
    }
  }

  const affected = Object.fromEntries(
    presentCodes.map((code) => {
      const typeIds = new Set(
        vehicleTypes
          .filter((type) => type.code === code)
          .map((type) => type.id),
      );
      return [
        code,
        {
          couponLinks: couponLinks.filter((link) =>
            typeIds.has(link.vehicle_type_id),
          ).length,
          servicePrices: servicePrices.filter((price) =>
            typeIds.has(price.vehicle_type_id),
          ).length,
          vehicles: vehicles.filter((vehicle) =>
            typeIds.has(vehicle.vehicle_type_id),
          ).length,
        },
      ];
    }),
  );

  const openActivePrices = servicePrices.filter(
    (price) => Number(price.is_active) === 1 && price.effective_to === null,
  );
  const priceGroups = new Map();
  for (const price of openActivePrices) {
    const type = typeById.get(price.vehicle_type_id);
    const targetCode = type
      ? (mappedCodeByTypeId.get(type.id) ?? type.code)
      : undefined;
    if (!targetCode) continue;
    const key = `${price.service_id}\u0000${targetCode}`;
    if (!priceGroups.has(key)) priceGroups.set(key, []);
    priceGroups.get(key).push({ ...price, targetCode });
  }
  const collisions = [];
  const losingPriceIds = [];
  for (const group of priceGroups.values()) {
    if (group.length < 2) continue;
    const winner = servicePriceWinner(group);
    const losers = group.filter((price) => price.id !== winner.id);
    losingPriceIds.push(...losers.map((price) => price.id));
    collisions.push({
      canonicalCode: winner.targetCode,
      effectiveFrom: winner.effective_from,
      loserIds: losers.map((price) => price.id).sort(),
      serviceId: winner.service_id,
      winnerId: winner.id,
      winnerPriceMinor: winner.price_minor,
    });
  }
  collisions.sort(
    (left, right) =>
      left.serviceId.localeCompare(right.serviceId) ||
      left.canonicalCode.localeCompare(right.canonicalCode),
  );

  const existingCouponKeys = new Set(
    couponLinks
      .filter((link) => !legacyIds.has(link.vehicle_type_id))
      .map((link) => {
        const type = typeById.get(link.vehicle_type_id);
        return type ? `${link.coupon_id}\u0000${type.code}` : undefined;
      })
      .filter(Boolean),
  );
  const couponTargetKeys = new Map();
  for (const link of couponLinks) {
    const type = typeById.get(link.vehicle_type_id);
    if (!type || !legacyIds.has(type.id)) continue;
    const targetCode = mapping[type.code];
    const key = `${link.coupon_id}\u0000${targetCode}`;
    couponTargetKeys.set(key, (couponTargetKeys.get(key) ?? 0) + 1);
  }
  const couponCollisions = [...couponTargetKeys].filter(
    ([key, count]) => count > 1 || existingCouponKeys.has(key),
  );

  return {
    affected,
    canonicalToInsert,
    collisions,
    couponCollisions: couponCollisions.map(([key, count]) => {
      const [couponId, canonicalCode] = key.split("\u0000");
      return { canonicalCode, count, couponId };
    }),
    couponLinksAffected: couponLinks.filter((link) =>
      legacyIds.has(link.vehicle_type_id),
    ).length,
    legacyTypes: legacyTypes.map((type) => ({
      code: type.code,
      id: type.id,
      organizationId: type.organization_id,
      targetCode: mapping[type.code],
    })),
    losingPriceIds: losingPriceIds.sort(),
    mapping,
    organizations,
  };
}

export function buildVehicleTypeMigrationStatements(plan) {
  const statements = [];
  for (const { code, organizationId } of plan.canonicalToInsert) {
    statements.push(
      `INSERT INTO vehicle_types (id, organization_id, code, name, display_order, is_active, created_at, updated_at, version)\n` +
        `SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(3))),2) || '-8' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))),\n` +
        `  ${quoteSqlString(organizationId)}, ${quoteSqlString(code)}, ${quoteSqlString(CANONICAL_VEHICLE_TYPE_NAMES[code])}, ${CANONICAL_VEHICLE_TYPE_CODES.indexOf(code)}, 1, datetime('now'), datetime('now'), 1\n` +
        `WHERE NOT EXISTS (SELECT 1 FROM vehicle_types WHERE organization_id = ${quoteSqlString(organizationId)} AND code = ${quoteSqlString(code)});`,
    );
  }
  if (plan.losingPriceIds.length > 0) {
    statements.push(
      `UPDATE service_prices SET is_active = 0 WHERE id IN (${plan.losingPriceIds.map(quoteSqlString).join(", ")});`,
    );
  }
  for (const legacy of plan.legacyTypes) {
    const target = quoteSqlString(legacy.targetCode);
    const legacyId = quoteSqlString(legacy.id);
    statements.push(
      `UPDATE vehicles SET vehicle_type_id = (SELECT target.id FROM vehicle_types target WHERE target.organization_id = vehicles.organization_id AND target.code = ${target})\n` +
        `WHERE vehicle_type_id = ${legacyId};`,
    );
    statements.push(
      `UPDATE service_prices SET vehicle_type_id = (SELECT target.id FROM vehicle_types target WHERE target.organization_id = service_prices.organization_id AND target.code = ${target})\n` +
        `WHERE vehicle_type_id = ${legacyId};`,
    );
  }
  const legacyIds = plan.legacyTypes.map((legacy) => legacy.id);
  if (legacyIds.length > 0) {
    for (const code of [
      ...new Set(plan.legacyTypes.map((legacy) => legacy.code)),
    ]) {
      statements.push(
        `INSERT OR IGNORE INTO coupon_eligible_vehicle_types (coupon_id, vehicle_type_id)\n` +
          `SELECT link.coupon_id, target.id FROM coupon_eligible_vehicle_types link\n` +
          `JOIN vehicle_types legacy ON legacy.id = link.vehicle_type_id\n` +
          `JOIN vehicle_types target ON target.organization_id = legacy.organization_id AND target.code = ${quoteSqlString(plan.mapping[code])}\n` +
          `WHERE legacy.code = ${quoteSqlString(code)};`,
      );
    }
    statements.push(
      `DELETE FROM coupon_eligible_vehicle_types WHERE vehicle_type_id IN (${legacyIds.map(quoteSqlString).join(", ")});`,
    );
    statements.push(
      `DELETE FROM vehicle_types WHERE id IN (${legacyIds.map(quoteSqlString).join(", ")})\n` +
        `AND NOT EXISTS (SELECT 1 FROM vehicles WHERE vehicle_type_id = vehicle_types.id)\n` +
        `AND NOT EXISTS (SELECT 1 FROM service_prices WHERE vehicle_type_id = vehicle_types.id)\n` +
        `AND NOT EXISTS (SELECT 1 FROM coupon_eligible_vehicle_types WHERE vehicle_type_id = vehicle_types.id);`,
    );
  }
  return statements;
}

export const IMMUTABILITY_TRIGGERS = [
  {
    aborts: ["invoices are immutable"],
    name: "tr_invoices_no_delete",
    operation: "DELETE",
    table: "invoices",
  },
  {
    aborts: ["issued invoices are immutable"],
    name: "tr_invoices_issued_no_update",
    operation: "UPDATE",
    table: "invoices",
  },
  {
    aborts: ["invoice items are immutable"],
    name: "tr_invoice_items_no_delete",
    operation: "DELETE",
    table: "invoice_items",
  },
  {
    aborts: ["invoice items are immutable"],
    name: "tr_invoice_items_no_update",
    operation: "UPDATE",
    table: "invoice_items",
  },
  {
    aborts: ["payments are append-only"],
    name: "tr_payments_no_delete",
    operation: "DELETE",
    table: "payments",
  },
  {
    aborts: ["payments are append-only"],
    name: "tr_payments_no_update",
    operation: "UPDATE",
    table: "payments",
  },
  {
    aborts: ["refunds are append-only"],
    name: "tr_refunds_no_delete",
    operation: "DELETE",
    table: "refunds",
  },
  {
    aborts: ["refunds are append-only"],
    name: "tr_refunds_no_update",
    operation: "UPDATE",
    table: "refunds",
  },
];

const CONSOLIDATION_TRIGGERS = [
  "tr_payments_no_delete",
  "tr_refunds_no_update",
  "tr_refunds_no_delete",
  "tr_invoices_no_delete",
  "tr_invoice_items_no_update",
  "tr_invoice_items_no_delete",
  "tr_timer_events_no_delete",
  "tr_timer_adjustments_no_delete",
  "tr_referral_reward_transactions_no_delete",
];

function countCheck(id, sql, expect, description) {
  return { description, expect, id, sql };
}

function count(sql) {
  return sql;
}

export const MIGRATION_CHECKS = {
  "0011_consolidate_vehicle_types.sql": [
    countCheck(
      "legacy-vehicle-types-removed",
      `SELECT COUNT(*) AS value FROM vehicle_types WHERE code IN (${LEGACY_VEHICLE_TYPE_CODES.map(quoteSqlString).join(", ")});`,
      0,
      "No legacy vehicle type codes remain.",
    ),
    countCheck(
      "canonical-vehicle-types-present",
      `SELECT COUNT(*) AS value FROM organizations o WHERE (SELECT COUNT(DISTINCT vt.code) FROM vehicle_types vt WHERE vt.organization_id = o.id AND vt.code IN (${CANONICAL_VEHICLE_TYPE_CODES.map(quoteSqlString).join(", ")})) <> 3;`,
      0,
      "Every organization has the three canonical vehicle types.",
    ),
    countCheck(
      "consolidation-triggers-present",
      `SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'trigger' AND name IN (${CONSOLIDATION_TRIGGERS.map(quoteSqlString).join(", ")});`,
      CONSOLIDATION_TRIGGERS.length,
      "All triggers recreated by 0011 are present.",
    ),
  ],
  "0012_vehicle_models.sql": [
    countCheck(
      "vehicle-models-table",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'table' AND name = 'vehicle_models';",
      ),
      1,
      "vehicle_models table exists.",
    ),
  ],
  "0013_vehicle_makes.sql": [
    countCheck(
      "vehicle-makes-table",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'table' AND name = 'vehicle_makes';",
      ),
      1,
      "vehicle_makes table exists.",
    ),
  ],
  "0014_location_place.sql": [
    countCheck(
      "wash-job-location-columns",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('wash_jobs') WHERE name IN ('location_place', 'location_captured_at');",
      ),
      2,
      "wash_jobs has the location place columns.",
    ),
  ],
  "0015_assigned_user_name_snapshot.sql": [
    countCheck(
      "assigned-user-snapshot-column",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('wash_jobs') WHERE name = 'assigned_user_name_snapshot';",
      ),
      1,
      "wash_jobs has assigned_user_name_snapshot.",
    ),
  ],
  "0016_billing_lock_and_benefits.sql": [
    countCheck(
      "billing-lock-columns",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('wash_jobs') WHERE name IN ('billing_locked_at', 'rounding_mode');",
      ),
      2,
      "wash_jobs has billing lock columns.",
    ),
    countCheck(
      "financial-operation-guards-table",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'table' AND name = 'financial_operation_guards';",
      ),
      1,
      "financial_operation_guards table exists.",
    ),
    countCheck(
      "coupon-redemption-active-index",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'index' AND name = 'ux_coupon_redemption_active';",
      ),
      1,
      "Active coupon redemption unique index exists.",
    ),
  ],
  "0017_invoice_discount_breakdown.sql": [
    countCheck(
      "invoice-discount-columns",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('invoices') WHERE name IN ('coupon_discount_minor', 'referral_discount_minor', 'reward_discount_minor', 'manual_discount_minor');",
      ),
      4,
      "invoices has all discount breakdown columns.",
    ),
  ],
  "0018_payment_methods.sql": [
    countCheck(
      "payment-paytm-method",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'table' AND name = 'payments' AND instr(sql, 'PAYTM') > 0;",
      ),
      1,
      "payments CHECK constraint includes PAYTM.",
    ),
    countCheck(
      "financial-views-present",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'view' AND name IN ('v_job_payment_totals', 'v_daily_financials');",
      ),
      2,
      "Both financial views exist.",
    ),
    countCheck(
      "financial-guard-triggers-present",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'trigger' AND name IN ('tr_payments_no_update','tr_payments_no_delete','tr_refunds_no_update','tr_refunds_no_delete','tr_payments_not_over_job_total','tr_refunds_not_over_payment','tr_invoices_no_delete','tr_invoices_issued_no_update','tr_invoice_items_no_update','tr_invoice_items_no_delete');",
      ),
      10,
      "Payment, refund and invoice triggers exist.",
    ),
  ],
  "0019_payment_tips.sql": [
    countCheck(
      "payment-tip-column",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('payments') WHERE name = 'tip_minor';",
      ),
      1,
      "payments has tip_minor.",
    ),
  ],
  "0020_employee_codes.sql": [
    countCheck(
      "employee-code-columns",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('users') WHERE name IN ('employee_code', 'employee_code_normalized');",
      ),
      2,
      "users has employee code columns.",
    ),
    countCheck(
      "employee-code-index",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'index' AND name = 'ux_users_employee_code';",
      ),
      1,
      "Employee code unique index exists.",
    ),
    countCheck(
      "payment-collector-columns",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('payments') WHERE name IN ('collected_by_user_id', 'collected_by_name_snapshot', 'collected_by_employee_code_snapshot');",
      ),
      3,
      "payments has collector snapshot columns.",
    ),
  ],
  "0021_wash_cards.sql": [
    countCheck(
      "wash-cards-tables",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'table' AND name IN ('wash_cards', 'wash_card_stamps');",
      ),
      2,
      "wash_cards and wash_card_stamps tables exist.",
    ),
    countCheck(
      "wash-cards-indexes",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'index' AND name IN ('ux_wash_cards_active_vehicle', 'ux_wash_card_stamp_job', 'ux_wash_card_redeem_job');",
      ),
      3,
      "Wash card partial unique indexes exist.",
    ),
    countCheck(
      "wash-job-wash-card-discount-column",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('wash_jobs') WHERE name = 'wash_card_discount_minor';",
      ),
      1,
      "wash_jobs has wash_card_discount_minor.",
    ),
  ],
  "0022_session_login_location.sql": [
    countCheck(
      "session-login-location-columns",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('user_sessions') WHERE name IN ('login_location_status', 'login_location_place', 'login_location_captured_at');",
      ),
      3,
      "user_sessions has login location columns.",
    ),
    countCheck(
      "user-last-login-location-columns",
      count(
        "SELECT COUNT(*) AS value FROM pragma_table_info('users') WHERE name IN ('last_login_location_place', 'last_login_location_at');",
      ),
      2,
      "users has last login location columns.",
    ),
    countCheck(
      "sessions-org-created-index",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'index' AND name = 'ix_sessions_org_created';",
      ),
      1,
      "ix_sessions_org_created index exists.",
    ),
  ],
  "0023_file_assets_storage_index.sql": [
    countCheck(
      "file-assets-storage-usage-index",
      count(
        "SELECT COUNT(*) AS value FROM sqlite_master WHERE type = 'index' AND name = 'ix_file_assets_storage_usage';",
      ),
      1,
      "ix_file_assets_storage_usage index exists.",
    ),
  ],
};

const checkRegistry = MIGRATION_CHECKS;

export function runMigrationChecks({ migrationNames, runSql }) {
  const results = [];
  for (const name of migrationNames) {
    for (const check of checkRegistry[name] ?? []) {
      let actual;
      let passed;
      let error;
      try {
        const rows = runSql(check.sql);
        actual = Number(rows[0]?.value);
        passed = actual === check.expect;
      } catch (thrown) {
        passed = false;
        error = thrown.message;
      }
      results.push({
        actual,
        description: check.description,
        error,
        expected: check.expect,
        id: check.id,
        migration: name,
        passed,
      });
    }
  }
  return results;
}

export function analyzeMigrationState({
  files,
  foreignKeyViolations = [],
  integrityMessages = ["ok"],
  recorded,
  runSql,
}) {
  const problems = [];
  const integrityOk =
    integrityMessages.length === 1 &&
    String(integrityMessages[0]).toLowerCase() === "ok";
  if (!integrityOk) {
    problems.push(
      `SQLite integrity check failed: ${integrityMessages.join(", ") || "no result"}.`,
    );
  }
  if (foreignKeyViolations.length > 0) {
    problems.push(
      `Foreign key check reported ${foreignKeyViolations.length} violation(s).`,
    );
  }

  const fileNames = files.map((file) => file.name);
  const fileSet = new Set(fileNames);
  const orderedRecords = [...recorded].sort(
    (left, right) => Number(left.id) - Number(right.id),
  );
  const recordedNames = orderedRecords.map((row) => row.name);
  const unexpected = recordedNames.filter((name) => !fileSet.has(name));
  if (unexpected.length > 0) {
    problems.push(
      `Recorded migration(s) missing from the repository: ${unexpected.join(", ")}.`,
    );
  }

  const knownRecorded = recordedNames.filter((name) => fileSet.has(name));
  const prefixMatches = knownRecorded.every(
    (name, index) => name === fileNames[index],
  );
  if (!prefixMatches) {
    problems.push(
      "Recorded migrations are not a contiguous prefix of the repository migration files (gap or out-of-order bookkeeping).",
    );
  }
  const missing = prefixMatches ? fileNames.slice(knownRecorded.length) : [];

  const checks = runMigrationChecks({
    migrationNames: [...knownRecorded, ...missing],
    runSql,
  });
  const failed = checks.filter((check) => !check.passed);
  for (const check of failed) {
    problems.push(
      `${check.migration} invariant "${check.id}" failed (expected ${check.expected}, got ${check.actual ?? check.error}).`,
    );
  }

  const unproven = missing.filter((name) => !(checkRegistry[name]?.length > 0));
  for (const name of unproven) {
    problems.push(
      `${name} has no registered verification check; its effects cannot be proven from the database.`,
    );
  }

  const hardFailure =
    !integrityOk ||
    foreignKeyViolations.length > 0 ||
    unexpected.length > 0 ||
    !prefixMatches ||
    failed.length > 0;
  const status = hardFailure
    ? "unsafe"
    : unproven.length > 0
      ? "indeterminate"
      : "safe";

  return {
    checks,
    failedChecks: failed,
    foreignKeyViolations: foreignKeyViolations.length,
    integrityOk,
    missing,
    pending: missing,
    problems,
    recorded: recordedNames,
    safeToInsert: status === "safe" ? missing : [],
    status,
    unexpected,
    unproven,
  };
}

export function buildReconciliationStatements(analysis) {
  if (analysis.status !== "safe") {
    throw new Error(
      `Refusing reconciliation: migration state is ${analysis.status}. ${analysis.problems.join(" ")}`,
    );
  }
  return analysis.safeToInsert.map(
    (name) =>
      `INSERT INTO d1_migrations (name, applied_at) SELECT ${quoteSqlString(name)}, datetime('now') WHERE NOT EXISTS (SELECT 1 FROM d1_migrations WHERE name = ${quoteSqlString(name)});`,
  );
}

export function buildMigrationManifest({ appliedMigrations, files }) {
  return {
    appliedMigrations: appliedMigrations
      .map((row) => ({
        appliedAt: row.applied_at,
        id: Number(row.id),
        name: row.name,
      }))
      .sort((left, right) => left.id - right.id),
    files: files
      .map((file) => ({
        name: file.name,
        sha256: file.sha256 ?? sha256Text(file.content ?? ""),
      }))
      .sort((left, right) => left.name.localeCompare(right.name)),
    generatedAt: new Date().toISOString(),
    version: 1,
  };
}

export function sha256Text(text) {
  return createHash("sha256").update(text).digest("hex");
}

export function verifyMigrationManifest(manifest) {
  const errors = [];
  if (manifest?.version !== 1) errors.push("Unsupported manifest version.");
  const applied = manifest?.appliedMigrations ?? [];
  const files = manifest?.files ?? [];
  const fileNames = new Set(files.map((file) => file.name));
  const appliedNames = applied.map((row) => row.name);
  if (new Set(appliedNames).size !== appliedNames.length) {
    errors.push("Manifest contains duplicate applied migration names.");
  }
  for (const row of applied) {
    if (!fileNames.has(row.name)) {
      errors.push(`Manifest records unknown migration ${row.name}.`);
    }
  }
  for (let index = 0; index < appliedNames.length; index += 1) {
    if (files[index]?.name !== appliedNames[index]) {
      errors.push(
        "Manifest applied migrations are not a contiguous prefix of the recorded file list.",
      );
      break;
    }
  }
  return { errors, ok: errors.length === 0 };
}

export function buildBookkeepingRestoreStatements(appliedMigrations) {
  return appliedMigrations.map((row) => {
    const appliedAt = row.applied_at ?? row.appliedAt;
    if (typeof appliedAt !== "string" || appliedAt.length === 0) {
      throw new Error(`Migration ${row.name} has no applied_at timestamp.`);
    }
    return `INSERT INTO d1_migrations (id, name, applied_at) SELECT ${Number(row.id)}, ${quoteSqlString(row.name)}, ${quoteSqlString(appliedAt)} WHERE NOT EXISTS (SELECT 1 FROM d1_migrations WHERE name = ${quoteSqlString(row.name)});`;
  });
}

export function classifyBookkeepingRestore({ manifest, targetRecorded }) {
  const expected = manifest.appliedMigrations.map((row) => row.name);
  const actual = targetRecorded.map((row) => row.name);
  if (expected.length === 0 && actual.length === 0) {
    return {
      action: "complete",
      missing: [],
      reason: "Backup and target both have no migration bookkeeping.",
    };
  }
  if (actual.length === 0) {
    return {
      action: "restore",
      missing: expected,
      reason: "Target has no migration bookkeeping.",
    };
  }
  const unexpected = actual.filter((name) => !expected.includes(name));
  if (unexpected.length > 0) {
    return {
      action: "refuse",
      missing: [],
      reason: `Target records migration(s) absent from the backup: ${unexpected.join(", ")}.`,
    };
  }
  if (actual.length > expected.length) {
    return {
      action: "refuse",
      missing: [],
      reason: "Target has more migration records than the backup.",
    };
  }
  if (actual.some((name, index) => name !== expected[index])) {
    return {
      action: "refuse",
      missing: [],
      reason: "Target migration bookkeeping is not a prefix of the backup.",
    };
  }
  const missing = expected.slice(actual.length);
  return {
    action: missing.length === 0 ? "complete" : "restore",
    missing,
    reason:
      missing.length === 0
        ? "Target bookkeeping already matches the backup."
        : "Target bookkeeping is a valid prefix of the backup.",
  };
}
