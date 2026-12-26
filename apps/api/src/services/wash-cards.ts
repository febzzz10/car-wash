import type { WashCardStatus } from "@washpro/contracts";
import {
  clampWashCardStampsRequired,
  clampWashCardValidityDays,
  computeWashCardProgress,
  formatWashCardWhatsAppBlock,
  type WashCardConfig,
  type WashCardProgress,
} from "@washpro/domain";

import type { AuthContext } from "../types";
import {
  booleanSetting,
  integerSetting,
  loadSettings,
  stringSetting,
} from "./settings";

export interface WashCardRow {
  readonly id: string;
  readonly organization_id: string;
  readonly vehicle_id: string;
  readonly customer_id: string;
  readonly status: WashCardStatus;
  readonly stamps_earned: number;
  readonly stamps_required: number;
  readonly reward_service_id: string | null;
  readonly reward_service_name_snapshot: string;
  readonly started_at: string;
  readonly expires_at: string;
  readonly completed_at: string | null;
  readonly redeemed_at: string | null;
  readonly redeemed_wash_job_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly version: number;
}

export async function loadWashCardConfig(
  env: Env,
  organizationId: string,
  branchId: string | null,
): Promise<WashCardConfig> {
  const settings = await loadSettings(env, organizationId, branchId);
  const enabled = booleanSetting(settings, "wash_card.enabled", false);
  const stampsRequired = clampWashCardStampsRequired(
    integerSetting(settings, "wash_card.stamps_required", 5),
  );
  const validityDays = clampWashCardValidityDays(
    integerSetting(settings, "wash_card.validity_days", 90),
  );
  const rawServiceId = stringSetting(
    settings,
    "wash_card.reward_service_id",
    "",
  ).trim();
  const rewardServiceId = rawServiceId.length > 0 ? rawServiceId : null;
  const allowStacking = booleanSetting(
    settings,
    "wash_card.allow_stacking",
    false,
  );

  let rewardServiceName = "Free Wash";
  if (rewardServiceId !== null) {
    const svc = await env.DB.prepare(
      "SELECT name FROM services WHERE id = ? AND organization_id = ?",
    )
      .bind(rewardServiceId, organizationId)
      .first<{ name: string }>();
    if (svc !== null && svc.name.trim().length > 0) {
      rewardServiceName = svc.name.trim();
    }
  }

  return {
    enabled,
    stampsRequired,
    validityDays,
    rewardServiceId,
    rewardServiceName,
    allowStacking,
  };
}

export function toWashCardProgress(
  row: WashCardRow,
  nowIso = new Date().toISOString(),
): WashCardProgress {
  return computeWashCardProgress(
    {
      status: row.status,
      stampsEarned: row.stamps_earned,
      stampsRequired: row.stamps_required,
      rewardServiceName: row.reward_service_name_snapshot,
      expiresAt: row.expires_at,
    },
    nowIso,
  );
}

export async function getLiveWashCardForVehicle(
  env: Env,
  organizationId: string,
  vehicleId: string,
): Promise<WashCardRow | null> {
  return env.DB.prepare(
    `SELECT * FROM wash_cards
     WHERE organization_id = ? AND vehicle_id = ?
       AND status IN ('ACTIVE', 'REWARD_READY')
     ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(organizationId, vehicleId)
    .first<WashCardRow>();
}

export async function resolveWashCardRewardPriceMinor(
  env: Env,
  organizationId: string,
  jobId: string,
  vehicleId: string,
  subtotalMinor: number,
  rewardServiceId: string | null,
): Promise<number> {
  if (rewardServiceId !== null) {
    // 1. Prefer the exact unit price on the job if that service is selected
    const jobItem = await env.DB.prepare(
      "SELECT unit_price_minor FROM wash_job_items WHERE wash_job_id = ? AND service_id = ? LIMIT 1",
    )
      .bind(jobId, rewardServiceId)
      .first<{ unit_price_minor: number }>();
    if (jobItem !== null) {
      return Math.min(jobItem.unit_price_minor, subtotalMinor);
    }

    // 2. Otherwise use the active vehicle-type price for the reward service
    const vehiclePrice = await env.DB.prepare(
      `SELECT sp.price_minor
       FROM vehicles v
       INNER JOIN service_prices sp ON sp.vehicle_type_id = v.vehicle_type_id
         AND sp.service_id = ? AND sp.organization_id = v.organization_id
         AND sp.is_active = 1 AND sp.effective_to IS NULL
       WHERE v.id = ? AND v.organization_id = ?
       LIMIT 1`,
    )
      .bind(rewardServiceId, vehicleId, organizationId)
      .first<{ price_minor: number }>();
    if (vehiclePrice !== null) {
      return Math.min(vehiclePrice.price_minor, subtotalMinor);
    }

    // 3. Fall back to the service base price
    const svc = await env.DB.prepare(
      "SELECT base_price_minor FROM services WHERE id = ? AND organization_id = ?",
    )
      .bind(rewardServiceId, organizationId)
      .first<{ base_price_minor: number }>();
    if (svc !== null) {
      return Math.min(svc.base_price_minor, subtotalMinor);
    }
  }

  // Fallback: discount the primary service item on the wash job
  const primaryItem = await env.DB.prepare(
    `SELECT wji.unit_price_minor
     FROM wash_job_items wji
     INNER JOIN services s ON s.id = wji.service_id
     WHERE wji.wash_job_id = ? AND s.service_kind = 'PRIMARY'
     LIMIT 1`,
  )
    .bind(jobId)
    .first<{ unit_price_minor: number }>();
  if (primaryItem !== null) {
    return Math.min(primaryItem.unit_price_minor, subtotalMinor);
  }
  return subtotalMinor;
}

export async function buildWashCardStampStatements(
  env: Env,
  params: {
    readonly auth: AuthContext;
    readonly jobId: string;
    readonly vehicleId: string;
    readonly customerId: string;
    readonly now: string;
    readonly guardJobVersion?: number;
  },
): Promise<D1PreparedStatement[]> {
  const config = await loadWashCardConfig(
    env,
    params.auth.organizationId,
    params.auth.branchId,
  );
  if (!config.enabled) return [];

  // Never stamp twice, and never stamp a job that redeemed a free Wash Card
  const existingEvent = await env.DB.prepare(
    `SELECT id FROM wash_card_stamps
     WHERE wash_job_id = ? AND event_type IN ('STAMP', 'REDEEM')
     LIMIT 1`,
  )
    .bind(params.jobId)
    .first<{ id: string }>();
  if (existingEvent !== null) return [];

  const existingCard = await getLiveWashCardForVehicle(
    env,
    params.auth.organizationId,
    params.vehicleId,
  );

  const statements: D1PreparedStatement[] = [];
  const guardSql =
    params.guardJobVersion !== undefined
      ? " AND EXISTS (SELECT 1 FROM wash_jobs WHERE id = ? AND status = 'COMPLETED' AND version = ?)"
      : "";
  const guardBind: unknown[] =
    params.guardJobVersion !== undefined
      ? [params.jobId, params.guardJobVersion]
      : [];

  const isExistingExpired =
    existingCard !== null &&
    Date.parse(existingCard.expires_at) < Date.parse(params.now);

  if (existingCard !== null && !isExistingExpired) {
    // Card is already full and waiting for redemption — don't over-stamp
    if (
      existingCard.status === "REWARD_READY" ||
      existingCard.stamps_earned >= existingCard.stamps_required
    ) {
      return [];
    }

    const nextStamps = existingCard.stamps_earned + 1;
    const reachedGoal = nextStamps >= existingCard.stamps_required;
    const nextStatus: WashCardStatus = reachedGoal ? "REWARD_READY" : "ACTIVE";
    const completedAt = reachedGoal ? params.now : null;

    statements.push(
      env.DB.prepare(
        `UPDATE wash_cards
         SET stamps_earned = ?, status = ?, completed_at = COALESCE(completed_at, ?),
             updated_at = ?, version = version + 1
         WHERE id = ? AND organization_id = ? AND version = ? AND status = 'ACTIVE'${guardSql}`,
      ).bind(
        nextStamps,
        nextStatus,
        completedAt,
        params.now,
        existingCard.id,
        params.auth.organizationId,
        existingCard.version,
        ...guardBind,
      ),
      env.DB.prepare(
        `INSERT INTO wash_card_stamps (id, organization_id, wash_card_id, wash_job_id, event_type, created_by_user_id, created_at)
         SELECT ?, ?, ?, ?, 'STAMP', ?, ?
         WHERE EXISTS (SELECT 1 FROM wash_cards WHERE id = ? AND version = ?)`,
      ).bind(
        crypto.randomUUID(),
        params.auth.organizationId,
        existingCard.id,
        params.jobId,
        params.auth.userId,
        params.now,
        existingCard.id,
        existingCard.version + 1,
      ),
    );
    return statements;
  }

  // Expire stale card first so partial unique index allows creating a fresh card
  if (existingCard !== null && isExistingExpired) {
    statements.push(
      env.DB.prepare(
        `UPDATE wash_cards
         SET status = 'EXPIRED', updated_at = ?, version = version + 1
         WHERE id = ? AND organization_id = ? AND version = ?${guardSql}`,
      ).bind(
        params.now,
        existingCard.id,
        params.auth.organizationId,
        existingCard.version,
        ...guardBind,
      ),
    );
  }

  const newCardId = crypto.randomUUID();
  const expiresAt = new Date(
    Date.parse(params.now) + config.validityDays * 86_400_000,
  ).toISOString();

  if (params.guardJobVersion !== undefined) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO wash_cards (
          id, organization_id, vehicle_id, customer_id, status,
          stamps_earned, stamps_required, reward_service_id, reward_service_name_snapshot,
          started_at, expires_at, created_at, updated_at, version
        )
        SELECT ?, ?, ?, ?, 'ACTIVE', 1, ?, ?, ?, ?, ?, ?, ?, 1
        FROM wash_jobs WHERE id = ? AND status = 'COMPLETED' AND version = ?`,
      ).bind(
        newCardId,
        params.auth.organizationId,
        params.vehicleId,
        params.customerId,
        config.stampsRequired,
        config.rewardServiceId,
        config.rewardServiceName,
        params.now,
        expiresAt,
        params.now,
        params.now,
        params.jobId,
        params.guardJobVersion,
      ),
      env.DB.prepare(
        `INSERT INTO wash_card_stamps (id, organization_id, wash_card_id, wash_job_id, event_type, created_by_user_id, created_at)
         SELECT ?, ?, ?, ?, 'STAMP', ?, ?
         WHERE EXISTS (SELECT 1 FROM wash_cards WHERE id = ?)`,
      ).bind(
        crypto.randomUUID(),
        params.auth.organizationId,
        newCardId,
        params.jobId,
        params.auth.userId,
        params.now,
        newCardId,
      ),
    );
  } else {
    statements.push(
      env.DB.prepare(
        `INSERT INTO wash_cards (
          id, organization_id, vehicle_id, customer_id, status,
          stamps_earned, stamps_required, reward_service_id, reward_service_name_snapshot,
          started_at, expires_at, created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, 'ACTIVE', 1, ?, ?, ?, ?, ?, ?, ?, 1)`,
      ).bind(
        newCardId,
        params.auth.organizationId,
        params.vehicleId,
        params.customerId,
        config.stampsRequired,
        config.rewardServiceId,
        config.rewardServiceName,
        params.now,
        expiresAt,
        params.now,
        params.now,
      ),
      env.DB.prepare(
        `INSERT INTO wash_card_stamps (id, organization_id, wash_card_id, wash_job_id, event_type, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, 'STAMP', ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        params.auth.organizationId,
        newCardId,
        params.jobId,
        params.auth.userId,
        params.now,
      ),
    );
  }

  return statements;
}

export async function buildWashCardReversalStatements(
  env: Env,
  params: {
    readonly auth: AuthContext;
    readonly jobId: string;
    readonly now: string;
  },
): Promise<D1PreparedStatement[]> {
  const stamp = await env.DB.prepare(
    `SELECT wcs.wash_card_id, wc.stamps_earned, wc.status, wc.version
     FROM wash_card_stamps wcs
     INNER JOIN wash_cards wc ON wc.id = wcs.wash_card_id
     WHERE wcs.wash_job_id = ? AND wcs.organization_id = ? AND wcs.event_type = 'STAMP'
       AND NOT EXISTS (
         SELECT 1 FROM wash_card_stamps rev
         WHERE rev.wash_job_id = wcs.wash_job_id AND rev.event_type = 'REVERSAL'
       )
     LIMIT 1`,
  )
    .bind(params.jobId, params.auth.organizationId)
    .first<{
      wash_card_id: string;
      stamps_earned: number;
      status: WashCardStatus;
      version: number;
    }>();

  if (stamp === null) return [];
  if (stamp.status !== "ACTIVE" && stamp.status !== "REWARD_READY") return [];

  const nextStamps = Math.max(0, stamp.stamps_earned - 1);
  return [
    env.DB.prepare(
      `UPDATE wash_cards
       SET stamps_earned = ?, status = 'ACTIVE', completed_at = NULL,
           updated_at = ?, version = version + 1
       WHERE id = ? AND organization_id = ? AND version = ? AND status IN ('ACTIVE', 'REWARD_READY')`,
    ).bind(
      nextStamps,
      params.now,
      stamp.wash_card_id,
      params.auth.organizationId,
      stamp.version,
    ),
    env.DB.prepare(
      `INSERT INTO wash_card_stamps (id, organization_id, wash_card_id, wash_job_id, event_type, created_by_user_id, created_at)
       SELECT ?, ?, ?, ?, 'REVERSAL', ?, ?
       WHERE EXISTS (SELECT 1 FROM wash_cards WHERE id = ? AND version = ?)`,
    ).bind(
      crypto.randomUUID(),
      params.auth.organizationId,
      stamp.wash_card_id,
      params.jobId,
      params.auth.userId,
      params.now,
      stamp.wash_card_id,
      stamp.version + 1,
    ),
  ];
}

export function buildWashCardWhatsAppMessage(input: {
  readonly customerName: string;
  readonly vehicleRegistration: string;
  readonly progress: WashCardProgress;
  readonly businessName?: string;
}): string {
  const biz = input.businessName?.trim() || "WashPro";
  return [
    `Hi ${input.customerName} 👋`,
    `Here is your ${biz} Wash Card for ${input.vehicleRegistration} 🚗✨`,
    "",
    formatWashCardWhatsAppBlock(input.progress),
    "",
    "No physical card needed — just share your vehicle number on your next visit! 😊",
    `- ${biz}`,
  ].join("\n");
}
