import type { Context } from "hono";

import type { AppBindings } from "../types";

export const R2_FREE_TIER_BYTES = 10_000_000_000;
export const R2_CLEANUP_TRIGGER_BYTES = 9_000_000_000;
export const R2_CLEANUP_TARGET_BYTES = 4_500_000_000;
export const R2_MIN_PROTECTED_AGE_DAYS = 7;

const LOCK_KEY = "storage:r2:prune_lock";
const LOCK_TTL_SECONDS = 120;
const LAST_CHECK_KEY = "storage:r2:last_check";
const LAST_CHECK_TTL_SECONDS = 300;
const WARNING_KEY = "storage:r2:quota_warning";
const WARNING_TTL_SECONDS = 86_400;
const MS_PER_DAY = 86_400_000;

export interface R2StorageCategorySummary {
  readonly bytes: number;
  readonly count: number;
}

export interface R2StorageSummary {
  readonly accountTotalBytes: number;
  readonly breakdown: {
    readonly businessLogos: R2StorageCategorySummary;
    readonly expenseReceipts: R2StorageCategorySummary;
    readonly invoicePdfs: R2StorageCategorySummary;
    readonly other: R2StorageCategorySummary;
    readonly vehiclePhotos: R2StorageCategorySummary;
  };
  readonly freeTierBytes: number;
  readonly minProtectedAgeDays: number;
  readonly organizationTotalBytes: number;
  readonly targetBytes: number;
  readonly triggerBytes: number;
  readonly usagePercent: number;
}

export interface R2CleanupOptions {
  readonly batchSize?: number;
  readonly maxBatches?: number;
  readonly minProtectedAgeDays?: number;
  readonly now?: Date;
  readonly skipLock?: boolean;
  readonly source?: "CRON" | "UPLOAD_TRIGGER" | "INVOICE_TRIGGER";
  readonly targetBytes?: number;
  readonly triggerBytes?: number;
}

export interface R2CleanupResult {
  readonly deletedCount: number;
  readonly deletedInvoicesCount: number;
  readonly deletedPhotosCount: number;
  readonly exhaustedEligible: boolean;
  readonly freedBytes: number;
  readonly skippedReason?: "BELOW_THRESHOLD" | "LOCKED";
  readonly totalBytesAfter: number;
  readonly totalBytesBefore: number;
  readonly warningLogged: boolean;
}

interface TotalBytesRow {
  readonly total_bytes: number;
}

interface BreakdownRow {
  readonly asset_type: string;
  readonly file_count: number;
  readonly total_bytes: number;
}

interface EligibleAssetRow {
  readonly asset_type: string;
  readonly branch_id: string | null;
  readonly bucket_name: "UPLOADS" | "INVOICES";
  readonly created_at: string;
  readonly id: string;
  readonly object_key: string;
  readonly organization_id: string;
  readonly size_bytes: number;
}

interface OrgPruneCounter {
  deletedCount: number;
  deletedInvoicesCount: number;
  deletedPhotosCount: number;
  freedBytes: number;
}

async function queryAccountTotalBytes(env: Env): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COALESCE(SUM(size_bytes), 0) AS total_bytes FROM file_assets WHERE upload_status IN ('READY', 'PENDING')",
  ).first<TotalBytesRow>();
  return Number(row?.total_bytes ?? 0);
}

export async function getR2StorageSummary(
  env: Env,
  organizationId: string,
): Promise<R2StorageSummary> {
  const [accountTotalBytes, breakdownResult] = await Promise.all([
    queryAccountTotalBytes(env),
    env.DB.prepare(
      `SELECT asset_type, COUNT(*) AS file_count, COALESCE(SUM(size_bytes), 0) AS total_bytes
       FROM file_assets
       WHERE organization_id = ? AND upload_status IN ('READY', 'PENDING')
       GROUP BY asset_type`,
    )
      .bind(organizationId)
      .all<BreakdownRow>(),
  ]);

  let vehiclePhotosBytes = 0;
  let vehiclePhotosCount = 0;
  let invoicePdfsBytes = 0;
  let invoicePdfsCount = 0;
  let businessLogosBytes = 0;
  let businessLogosCount = 0;
  let expenseReceiptsBytes = 0;
  let expenseReceiptsCount = 0;
  let otherBytes = 0;
  let otherCount = 0;
  let organizationTotalBytes = 0;

  for (const row of breakdownResult.results) {
    const bytes = Number(row.total_bytes ?? 0);
    const count = Number(row.file_count ?? 0);
    organizationTotalBytes += bytes;
    if (
      row.asset_type === "VEHICLE_LIVE_PHOTO" ||
      row.asset_type === "VEHICLE_PROFILE_PHOTO"
    ) {
      vehiclePhotosBytes += bytes;
      vehiclePhotosCount += count;
    } else if (row.asset_type === "INVOICE_PDF") {
      invoicePdfsBytes += bytes;
      invoicePdfsCount += count;
    } else if (row.asset_type === "BUSINESS_LOGO") {
      businessLogosBytes += bytes;
      businessLogosCount += count;
    } else if (row.asset_type === "EXPENSE_RECEIPT") {
      expenseReceiptsBytes += bytes;
      expenseReceiptsCount += count;
    } else {
      otherBytes += bytes;
      otherCount += count;
    }
  }

  const usagePercent = Math.min(
    100,
    Math.round((accountTotalBytes / R2_FREE_TIER_BYTES) * 1000) / 10,
  );

  return {
    accountTotalBytes,
    breakdown: {
      businessLogos: { bytes: businessLogosBytes, count: businessLogosCount },
      expenseReceipts: {
        bytes: expenseReceiptsBytes,
        count: expenseReceiptsCount,
      },
      invoicePdfs: { bytes: invoicePdfsBytes, count: invoicePdfsCount },
      other: { bytes: otherBytes, count: otherCount },
      vehiclePhotos: { bytes: vehiclePhotosBytes, count: vehiclePhotosCount },
    },
    freeTierBytes: R2_FREE_TIER_BYTES,
    minProtectedAgeDays: R2_MIN_PROTECTED_AGE_DAYS,
    organizationTotalBytes,
    targetBytes: R2_CLEANUP_TARGET_BYTES,
    triggerBytes: R2_CLEANUP_TRIGGER_BYTES,
    usagePercent,
  };
}

export async function enforceR2StorageBudget(
  env: Env,
  options: R2CleanupOptions = {},
): Promise<R2CleanupResult> {
  const now = options.now ?? new Date();
  const triggerBytes = Math.max(
    0,
    options.triggerBytes ?? R2_CLEANUP_TRIGGER_BYTES,
  );
  const rawTargetBytes = Math.max(
    0,
    options.targetBytes ?? R2_CLEANUP_TARGET_BYTES,
  );
  const effectiveTarget = Math.min(rawTargetBytes, triggerBytes);
  const minProtectedAgeDays = Math.max(
    0,
    options.minProtectedAgeDays ?? R2_MIN_PROTECTED_AGE_DAYS,
  );
  const batchSize = Math.max(1, Math.min(50, Math.floor(options.batchSize ?? 50)));
  const maxBatches = Math.max(1, Math.floor(options.maxBatches ?? 10));
  const source = options.source ?? "CRON";
  const skipLock = options.skipLock ?? false;

  if (!skipLock) {
    const existingLock = await env.CACHE.get(LOCK_KEY);
    if (existingLock !== null) {
      const total = await queryAccountTotalBytes(env);
      return {
        deletedCount: 0,
        deletedInvoicesCount: 0,
        deletedPhotosCount: 0,
        exhaustedEligible: false,
        freedBytes: 0,
        skippedReason: "LOCKED",
        totalBytesAfter: total,
        totalBytesBefore: total,
        warningLogged: false,
      };
    }
    await env.CACHE.put(LOCK_KEY, now.toISOString(), {
      expirationTtl: LOCK_TTL_SECONDS,
    });
  }

  try {
    const totalBytesBefore = await queryAccountTotalBytes(env);
    if (totalBytesBefore < triggerBytes) {
      return {
        deletedCount: 0,
        deletedInvoicesCount: 0,
        deletedPhotosCount: 0,
        exhaustedEligible: false,
        freedBytes: 0,
        skippedReason: "BELOW_THRESHOLD",
        totalBytesAfter: totalBytesBefore,
        totalBytesBefore,
        warningLogged: false,
      };
    }

    const cutoffIso = new Date(
      now.getTime() - minProtectedAgeDays * MS_PER_DAY,
    ).toISOString();
    const timestamp = now.toISOString();

    let deletedCount = 0;
    let deletedPhotosCount = 0;
    let deletedInvoicesCount = 0;
    let freedBytes = 0;
    let exhaustedEligible = false;
    const perOrg = new Map<string, OrgPruneCounter>();

    for (let batchIndex = 0; batchIndex < maxBatches; batchIndex += 1) {
      if (totalBytesBefore - freedBytes <= effectiveTarget) {
        break;
      }

      const candidates = await env.DB.prepare(
        `SELECT fa.id, fa.organization_id, fa.branch_id, fa.bucket_name,
                fa.object_key, fa.asset_type, fa.size_bytes, fa.created_at
         FROM file_assets fa
         WHERE fa.upload_status = 'READY'
           AND (
             (fa.bucket_name = 'UPLOADS' AND fa.asset_type IN ('VEHICLE_LIVE_PHOTO', 'VEHICLE_PROFILE_PHOTO'))
             OR (fa.bucket_name = 'INVOICES' AND fa.asset_type = 'INVOICE_PDF')
           )
           AND fa.created_at < ?
           AND NOT EXISTS (
             SELECT 1
             FROM vehicle_photos vp
             INNER JOIN wash_jobs wj ON wj.id = vp.wash_job_id
             WHERE vp.file_asset_id = fa.id
               AND wj.status IN ('DRAFT', 'WAITING', 'IN_PROGRESS', 'PAUSED')
           )
         ORDER BY fa.created_at ASC, fa.id ASC
         LIMIT ?`,
      )
        .bind(cutoffIso, batchSize)
        .all<EligibleAssetRow>();

      if (candidates.results.length === 0) {
        exhaustedEligible = true;
        break;
      }

      const selected: EligibleAssetRow[] = [];
      let batchFreed = 0;
      for (const row of candidates.results) {
        if (totalBytesBefore - (freedBytes + batchFreed) <= effectiveTarget) {
          break;
        }
        selected.push(row);
        batchFreed += Number(row.size_bytes ?? 0);
      }

      if (selected.length === 0) {
        break;
      }

      const uploadKeys: string[] = [];
      const invoiceKeys: string[] = [];
      for (const item of selected) {
        if (item.bucket_name === "INVOICES") {
          invoiceKeys.push(item.object_key);
        } else {
          uploadKeys.push(item.object_key);
        }
      }

      if (uploadKeys.length > 0) {
        await env.UPLOADS.delete(uploadKeys);
      }
      if (invoiceKeys.length > 0) {
        await env.INVOICES.delete(invoiceKeys);
      }

      const statements: D1PreparedStatement[] = [];
      for (const item of selected) {
        if (item.asset_type !== "INVOICE_PDF") {
          statements.push(
            env.DB.prepare(
              "DELETE FROM vehicle_photos WHERE file_asset_id = ?",
            ).bind(item.id),
          );
        }
        statements.push(
          env.DB.prepare(
            "UPDATE file_assets SET upload_status = 'DELETED', deleted_at = ? WHERE id = ? AND upload_status = 'READY'",
          ).bind(timestamp, item.id),
        );
      }

      for (let i = 0; i < statements.length; i += 100) {
        await env.DB.batch(statements.slice(i, i + 100));
      }

      for (const item of selected) {
        const size = Number(item.size_bytes ?? 0);
        const isInvoice = item.asset_type === "INVOICE_PDF";
        deletedCount += 1;
        freedBytes += size;
        if (isInvoice) {
          deletedInvoicesCount += 1;
        } else {
          deletedPhotosCount += 1;
        }
        let counter = perOrg.get(item.organization_id);
        if (counter === undefined) {
          counter = {
            deletedCount: 0,
            deletedInvoicesCount: 0,
            deletedPhotosCount: 0,
            freedBytes: 0,
          };
          perOrg.set(item.organization_id, counter);
        }
        counter.deletedCount += 1;
        counter.freedBytes += size;
        if (isInvoice) {
          counter.deletedInvoicesCount += 1;
        } else {
          counter.deletedPhotosCount += 1;
        }
      }
    }

    const totalBytesAfter = Math.max(0, totalBytesBefore - freedBytes);

    if (perOrg.size > 0) {
      const auditStatements: D1PreparedStatement[] = [];
      for (const [organizationId, counter] of perOrg.entries()) {
        auditStatements.push(
          env.DB.prepare(
            `INSERT INTO audit_logs (
               id, organization_id, action, record_type, severity,
               new_value_json, reason, created_at
             ) VALUES (?, ?, 'R2_STORAGE_QUOTA_PRUNED', 'STORAGE_QUOTA', 'INFO', ?, 'R2_STORAGE_QUOTA_POLICY', ?)`,
          ).bind(
            crypto.randomUUID(),
            organizationId,
            JSON.stringify({
              deletedCount: counter.deletedCount,
              deletedInvoicesCount: counter.deletedInvoicesCount,
              deletedPhotosCount: counter.deletedPhotosCount,
              freedBytes: counter.freedBytes,
              minProtectedAgeDays,
              source,
              targetBytes: effectiveTarget,
              totalBytesAfter,
              totalBytesBefore,
              triggerBytes,
            }),
            timestamp,
          ),
        );
      }
      await env.DB.batch(auditStatements);
    }

    let warningLogged = false;
    if (totalBytesAfter >= triggerBytes && exhaustedEligible) {
      const warningAlreadySent = await env.CACHE.get(WARNING_KEY);
      if (warningAlreadySent === null) {
        await env.CACHE.put(WARNING_KEY, timestamp, {
          expirationTtl: WARNING_TTL_SECONDS,
        });
        const orgs = await env.DB.prepare(
          "SELECT DISTINCT organization_id FROM file_assets WHERE upload_status IN ('READY', 'PENDING')",
        ).all<{ readonly organization_id: string }>();
        if (orgs.results.length > 0) {
          await env.DB.batch(
            orgs.results.map((org) =>
              env.DB.prepare(
                `INSERT INTO audit_logs (
                   id, organization_id, action, record_type, severity,
                   new_value_json, reason, created_at
                 ) VALUES (?, ?, 'R2_STORAGE_QUOTA_WARNING', 'STORAGE_QUOTA', 'WARNING', ?, 'R2_STORAGE_QUOTA_EXHAUSTED', ?)`,
              ).bind(
                crypto.randomUUID(),
                org.organization_id,
                JSON.stringify({
                  minProtectedAgeDays,
                  source,
                  targetBytes: effectiveTarget,
                  totalBytesAfter,
                  totalBytesBefore,
                  triggerBytes,
                }),
                timestamp,
              ),
            ),
          );
          warningLogged = true;
        }
      }
    }

    return {
      deletedCount,
      deletedInvoicesCount,
      deletedPhotosCount,
      exhaustedEligible,
      freedBytes,
      totalBytesAfter,
      totalBytesBefore,
      warningLogged,
    };
  } finally {
    if (!skipLock) {
      await env.CACHE.delete(LOCK_KEY).catch(() => undefined);
    }
  }
}

export function scheduleR2StorageCheck(
  c: Context<AppBindings>,
  source: "UPLOAD_TRIGGER" | "INVOICE_TRIGGER",
): void {
  let executionCtx: { waitUntil(promise: Promise<unknown>): void };
  try {
    executionCtx = c.executionCtx;
  } catch {
    return;
  }
  executionCtx.waitUntil(
    (async () => {
      const lastCheck = await c.env.CACHE.get(LAST_CHECK_KEY);
      if (lastCheck !== null) return;
      await c.env.CACHE.put(LAST_CHECK_KEY, new Date().toISOString(), {
        expirationTtl: LAST_CHECK_TTL_SECONDS,
      });
      await enforceR2StorageBudget(c.env, { maxBatches: 4, source });
    })().catch(() => undefined),
  );
}
