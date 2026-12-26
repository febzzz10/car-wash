import type { BenefitsInput } from "@washpro/contracts";
import {
  calculateBill,
  normalizeCode,
  validateCoupon,
  validateReferral,
  validateWashCardRedemption,
  type BillResult,
} from "@washpro/domain";
import { ApiError } from "../http/errors";
import type { AuthContext } from "../types";
import {
  booleanSetting,
  integerSetting,
  stringSetting,
  type SettingMap,
} from "./settings";
import {
  getLiveWashCardForVehicle,
  loadWashCardConfig,
  resolveWashCardRewardPriceMinor,
  type WashCardRow,
} from "./wash-cards";

export interface ValidatedCouponInfo {
  readonly id: string;
  readonly code: string;
  readonly discountType: string;
  readonly discountValue: number;
}

export interface ValidatedReferralInfo {
  readonly codeId: string;
  readonly code: string;
  readonly discountMinor: number;
  readonly referrerCustomerId: string;
}

export interface ValidatedRewardInfo {
  readonly id: string;
  readonly amountMinor: number;
  readonly effectiveBalanceMinor: number;
  readonly version: number;
}

export interface BenefitJobContext {
  readonly id: string;
  readonly customer_id: string;
  readonly vehicle_id: string;
  readonly subtotal_minor: number;
  readonly rounding_mode: string | null;
}

export interface ValidatedJobBenefits {
  readonly bill: BillResult;
  readonly newCoupon: ValidatedCouponInfo | null;
  readonly prevCouponCount: number;
  readonly newReferral: ValidatedReferralInfo | null;
  readonly newReward: ValidatedRewardInfo | null;
  readonly redeemedWashCard: WashCardRow | null;
  readonly applied: {
    readonly washCard: {
      readonly id: string;
      readonly rewardServiceName: string;
      readonly discountMinor: number;
    } | null;
    readonly coupon: {
      readonly id: string;
      readonly code: string;
      readonly discountMinor: number;
    } | null;
    readonly referral: {
      readonly code: string;
      readonly discountMinor: number;
    } | null;
    readonly reward: {
      readonly id: string;
      readonly amountMinor: number;
    } | null;
    readonly manualDiscount: {
      readonly amountMinor: number;
      readonly reason: string;
    } | null;
  };
}

function parseStringArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export async function validateJobBenefits(
  env: Env,
  auth: AuthContext,
  job: BenefitJobContext,
  benefits: BenefitsInput,
  settings: SettingMap,
): Promise<ValidatedJobBenefits> {
  if (job.rounding_mode === null) {
    throw new ApiError(
      422,
      "ROUNDING_MODE_UNKNOWN",
      "Legacy billing cannot be recalculated.",
    );
  }

  const [items, vehicleType, visits] = await Promise.all([
    env.DB.prepare(
      "SELECT service_id, unit_price_minor FROM wash_job_items WHERE wash_job_id = ? ORDER BY display_order",
    )
      .bind(job.id)
      .all<{ service_id: string | null; unit_price_minor: number }>(),
    env.DB.prepare(
      "SELECT vehicle_type_id FROM vehicles WHERE id = (SELECT vehicle_id FROM wash_jobs WHERE id = ?)",
    )
      .bind(job.id)
      .first<{ vehicle_type_id: string }>(),
    env.DB.prepare("SELECT total_visits_cached FROM customers WHERE id = ?")
      .bind(job.customer_id)
      .first<number>("total_visits_cached"),
  ]);
  const serviceIds = items.results
    .map((i) => i.service_id)
    .filter((s): s is string => s !== null);
  const billItems = items.results.map((i) => ({
    unitPriceMinor: i.unit_price_minor,
    quantity: 1,
  }));
  const completedVisits = visits ?? 0;

  let couponDiscountMinor = 0;
  let newCoupon: ValidatedCouponInfo | null = null;
  let prevCouponCount = 0;
  const couponCodeStr = benefits.couponCode;
  if (couponCodeStr !== undefined && couponCodeStr.trim() !== "") {
    const coupon = await env.DB.prepare(
      "SELECT * FROM coupons WHERE organization_id = ? AND code_normalized = ?",
    )
      .bind(auth.organizationId, normalizeCode(couponCodeStr))
      .first<Record<string, unknown>>();
    if (coupon === null)
      throw new ApiError(
        422,
        "COUPON_INVALID",
        "The coupon code is invalid.",
        { "benefits.couponCode": "The coupon code is invalid." },
      );

    const [eligibleSvcs, eligibleVTypes, usageCount] = await Promise.all([
      env.DB.prepare(
        "SELECT service_id FROM coupon_eligible_services WHERE coupon_id = ?",
      )
        .bind(coupon.id as string)
        .all<{ service_id: string }>(),
      env.DB.prepare(
        "SELECT vehicle_type_id FROM coupon_eligible_vehicle_types WHERE coupon_id = ?",
      )
        .bind(coupon.id as string)
        .all<{ vehicle_type_id: string }>(),
      env.DB.prepare(
        "SELECT COUNT(*) AS count FROM coupon_redemptions WHERE coupon_id = ? AND customer_id = ? AND status IN ('RESERVED','REDEEMED') AND wash_job_id <> ?",
      )
        .bind(coupon.id as string, job.customer_id, job.id)
        .first<number>("count"),
    ]);

    const v = validateCoupon(
      {
        active: (coupon.is_active as number) === 1,
        code: coupon.code as string,
        discountType: coupon.discount_type as "FIXED" | "PERCENTAGE",
        discountValue: coupon.discount_value as number,
        eligibleServiceIds: eligibleSvcs.results.map((r) => r.service_id),
        eligibleVehicleTypeIds: eligibleVTypes.results.map(
          (r) => r.vehicle_type_id,
        ),
        expiresAt: coupon.expires_at as string,
        maximumDiscountMinor: coupon.maximum_discount_minor as number | null,
        minimumBillMinor: coupon.minimum_bill_minor as number,
        newCustomersOnly: (coupon.new_customers_only as number) === 1,
        perCustomerLimit: coupon.usage_limit_per_customer as number | null,
        startsAt: coupon.start_at as string,
        totalUsageLimit: coupon.total_usage_limit as number | null,
      },
      {
        customerCompletedVisits: completedVisits,
        customerUsageCount: usageCount ?? 0,
        now: new Date().toISOString(),
        serviceIds,
        subtotalMinor: job.subtotal_minor,
        totalUsageCount: coupon.total_usage_count_cached as number,
        vehicleTypeId: vehicleType?.vehicle_type_id ?? "",
      },
    );
    if (!v.valid)
      throw new ApiError(422, v.reason, "The coupon is not eligible.", {
        "benefits.couponCode": "The coupon is not eligible for this wash.",
      });
    couponDiscountMinor = v.discountMinor;
    newCoupon = {
      id: coupon.id as string,
      code: coupon.code as string,
      discountType: coupon.discount_type as string,
      discountValue: coupon.discount_value as number,
    };
    prevCouponCount = coupon.total_usage_count_cached as number;
  }

  let referralDiscountMinor = 0;
  let newReferral: ValidatedReferralInfo | null = null;
  const referralCodeStr = benefits.referralCode;
  if (referralCodeStr !== undefined && referralCodeStr.trim() !== "") {
    const code = await env.DB.prepare(
      "SELECT * FROM referral_codes WHERE organization_id = ? AND code_normalized = ?",
    )
      .bind(auth.organizationId, normalizeCode(referralCodeStr))
      .first<Record<string, unknown>>();
    if (code === null)
      throw new ApiError(
        422,
        "REFERRAL_INVALID",
        "The referral code is invalid.",
        { "benefits.referralCode": "The referral code is invalid." },
      );

    const alreadyUsed = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM referral_redemptions WHERE referred_customer_id = ? AND status IN ('PENDING','QUALIFIED','REWARD_ISSUED') AND referred_wash_job_id <> ?",
    )
      .bind(job.customer_id, job.id)
      .first<number>("count");

    const friendType = stringSetting(
      settings,
      "referral.friend_discount_type",
      "FIXED",
    ) as "FIXED" | "PERCENTAGE";
    const rv = validateReferral(
      {
        enabled: booleanSetting(settings, "referral.enabled", true),
        status: code.status as "ACTIVE" | "DISABLED" | "EXPIRED",
        referrerCustomerId: code.customer_id as string,
        expiresAt: code.expires_at as string | null,
        friendDiscountType: friendType,
        friendDiscountValue: integerSetting(
          settings,
          "referral.friend_discount_value",
          0,
        ),
        minimumBillMinor: integerSetting(
          settings,
          "referral.minimum_bill_minor",
          0,
        ),
        maximumDiscountMinor:
          integerSetting(settings, "referral.maximum_discount_minor", 0) ||
          null,
        eligibleServiceIds: parseStringArray(
          stringSetting(settings, "referral.eligible_service_ids", "[]"),
        ),
        eligibleVehicleTypeIds: parseStringArray(
          stringSetting(settings, "referral.eligible_vehicle_type_ids", "[]"),
        ),
        newCustomersOnly: booleanSetting(
          settings,
          "referral.new_customers_only",
          true,
        ),
      },
      {
        now: new Date().toISOString(),
        referredCustomerId: job.customer_id,
        subtotalMinor: job.subtotal_minor,
        completedVisits,
        benefitAlreadyUsed: (alreadyUsed ?? 0) > 0,
        serviceIds,
        vehicleTypeId: vehicleType?.vehicle_type_id ?? "",
      },
    );
    if (!rv.valid)
      throw new ApiError(422, rv.reason, "The referral is not eligible.", {
        "benefits.referralCode": "The referral is not eligible.",
      });
    referralDiscountMinor = rv.discountMinor;
    newReferral = {
      codeId: code.id as string,
      code: code.code as string,
      discountMinor: rv.discountMinor,
      referrerCustomerId: code.customer_id as string,
    };
  }

  // Validate Wash Card BEFORE capping reward and manual discounts so the
  // capped amounts always match calculateBill()'s discount application order
  // (washCard -> coupon -> referral -> reward -> manual).
  let washCardDiscountMinor = 0;
  let redeemedWashCard: WashCardRow | null = null;
  if (benefits.useWashCard === true) {
    const wcConfig = await loadWashCardConfig(
      env,
      auth.organizationId,
      auth.branchId,
    );
    const liveCard = await getLiveWashCardForVehicle(
      env,
      auth.organizationId,
      job.vehicle_id,
    );
    const hasOtherBenefits =
      couponDiscountMinor > 0 ||
      referralDiscountMinor > 0 ||
      benefits.rewardId !== undefined ||
      benefits.manualDiscountMinor > 0;
    const rewardPriceMinor = await resolveWashCardRewardPriceMinor(
      env,
      auth.organizationId,
      job.id,
      job.vehicle_id,
      job.subtotal_minor,
      liveCard?.reward_service_id ?? wcConfig.rewardServiceId,
    );
    const wcv = validateWashCardRedemption(
      liveCard !== null
        ? {
            status: liveCard.status,
            stampsEarned: liveCard.stamps_earned,
            stampsRequired: liveCard.stamps_required,
            rewardServiceName: liveCard.reward_service_name_snapshot,
            expiresAt: liveCard.expires_at,
          }
        : null,
      wcConfig,
      {
        nowIso: new Date().toISOString(),
        subtotalMinor: job.subtotal_minor,
        rewardServicePriceMinor: rewardPriceMinor,
        hasOtherBenefits,
      },
    );
    if (!wcv.valid) {
      throw new ApiError(
        422,
        wcv.reason,
        wcv.reason === "WASH_CARD_STACKING_NOT_ALLOWED"
          ? "Wash Card free wash cannot be combined with other discounts."
          : wcv.reason === "WASH_CARD_EXPIRED"
            ? "This Wash Card has expired."
            : wcv.reason === "WASH_CARD_DISABLED"
              ? "Wash Card is disabled for this business."
              : "No ready Wash Card reward is available for this vehicle.",
        { "benefits.useWashCard": "Wash Card cannot be applied." },
      );
    }
    washCardDiscountMinor = wcv.discountMinor;
    redeemedWashCard = liveCard;
  }

  let rewardDiscountMinor = 0;
  let newReward: ValidatedRewardInfo | null = null;
  if (benefits.rewardId !== undefined) {
    const reward = await env.DB.prepare(
      "SELECT id, remaining_amount_minor, active_reservation_amount_minor, status, reserved_for_wash_job_id, version FROM referral_rewards WHERE id = ? AND organization_id = ? AND customer_id = ?",
    )
      .bind(benefits.rewardId, auth.organizationId, job.customer_id)
      .first<Record<string, unknown>>();
    if (reward === null)
      throw new ApiError(
        422,
        "REWARD_NOT_FOUND",
        "The selected reward is unavailable.",
        { "benefits.rewardId": "The selected reward is unavailable." },
      );

    const isAvail =
      reward.status === "AVAILABLE" && reward.reserved_for_wash_job_id === null;
    const isOwn =
      reward.status === "RESERVED" && reward.reserved_for_wash_job_id === job.id;
    if (!isAvail && !isOwn)
      throw new ApiError(
        422,
        "REWARD_UNAVAILABLE",
        "This reward is not available.",
        { "benefits.rewardId": "This reward is not available." },
      );

    const effBalance =
      (reward.remaining_amount_minor as number) +
      (isOwn ? (reward.active_reservation_amount_minor as number) : 0);
    const requested = benefits.rewardAmountMinor ?? effBalance;
    if (requested > effBalance)
      throw new ApiError(
        422,
        "REWARD_INSUFFICIENT",
        "The requested amount exceeds available reward.",
        {
          "benefits.rewardAmountMinor":
            "The requested amount exceeds available reward.",
        },
      );
    const remainingBeforeReward = Math.max(
      0,
      job.subtotal_minor -
        washCardDiscountMinor -
        couponDiscountMinor -
        referralDiscountMinor,
    );
    rewardDiscountMinor = Math.min(requested, remainingBeforeReward);
    newReward = {
      id: reward.id as string,
      amountMinor: rewardDiscountMinor,
      effectiveBalanceMinor: effBalance,
      version: reward.version as number,
    };
  }

  const manualDiscountEnabled = booleanSetting(
    settings,
    "payment.manual_discount_enabled",
    false,
  );
  if (benefits.manualDiscountMinor > 0 && !manualDiscountEnabled)
    throw new ApiError(
      403,
      "MANUAL_DISCOUNT_DISABLED",
      "Manual discounts are disabled for this business.",
      {
        "benefits.manualDiscountMinor":
          "Manual discounts are disabled for this business.",
      },
    );
  if (benefits.manualDiscountMinor > 0) {
    const maxManual = Math.max(
      0,
      job.subtotal_minor -
        washCardDiscountMinor -
        couponDiscountMinor -
        referralDiscountMinor -
        rewardDiscountMinor,
    );
    if (benefits.manualDiscountMinor > maxManual)
      throw new ApiError(
        422,
        "MANUAL_DISCOUNT_EXCEEDS_TOTAL",
        "The manual discount exceeds the remaining bill amount.",
        {
          "benefits.manualDiscountMinor":
            "The manual discount exceeds the remaining bill amount.",
        },
      );
  }

  const taxRate = booleanSetting(settings, "tax.enabled", true)
    ? integerSetting(settings, "tax.rate_basis_points", 0)
    : 0;
  const bill = calculateBill({
    washCardDiscountMinor,
    couponDiscountMinor,
    referralDiscountMinor,
    rewardDiscountMinor,
    manualDiscountMinor: benefits.manualDiscountMinor,
    items: billItems,
    roundingMode: job.rounding_mode as "NONE" | "NEAREST_RUPEE",
    taxRateBasisPoints: taxRate,
  });

  if (newReward !== null) {
    newReward = { ...newReward, amountMinor: bill.rewardDiscountMinor };
  }

  return {
    bill,
    newCoupon,
    prevCouponCount,
    newReferral,
    newReward,
    redeemedWashCard,
    applied: {
      washCard: redeemedWashCard
        ? {
            id: redeemedWashCard.id,
            rewardServiceName: redeemedWashCard.reward_service_name_snapshot,
            discountMinor: bill.washCardDiscountMinor,
          }
        : null,
      coupon: newCoupon
        ? {
            id: newCoupon.id,
            code: newCoupon.code,
            discountMinor: bill.couponDiscountMinor,
          }
        : null,
      referral: newReferral
        ? {
            code: newReferral.code,
            discountMinor: bill.referralDiscountMinor,
          }
        : null,
      reward: newReward
        ? { id: newReward.id, amountMinor: bill.rewardDiscountMinor }
        : null,
      manualDiscount:
        bill.manualDiscountMinor > 0
          ? {
              amountMinor: bill.manualDiscountMinor,
              reason: benefits.manualDiscountReason ?? "",
            }
          : null,
    },
  };
}

export function buildReferralQualificationStatements(
  env: Env,
  params: {
    readonly auth: AuthContext;
    readonly jobId: string;
    readonly referralRedemptionId: string;
    readonly referrerCustomerId: string;
    readonly rewardType: "FIXED" | "PERCENTAGE";
    readonly rewardValue: number;
    readonly billTotalAmountMinor: number;
    readonly settings: SettingMap;
    readonly now: string;
    readonly guardJobVersion?: number;
    readonly guardOperation?: {
      readonly operationId: string;
      readonly prevReferralCount: number;
    };
  },
): D1PreparedStatement[] {
  const calculated =
    params.rewardType === "FIXED"
      ? params.rewardValue
      : Math.floor(
          (params.billTotalAmountMinor * params.rewardValue + 5_000) / 10_000,
        );
  const maximum = integerSetting(
    params.settings,
    "referral.reward_maximum_minor",
    0,
  );
  const rewardAmount = maximum > 0 ? Math.min(calculated, maximum) : calculated;
  const rewardId = crypto.randomUUID();
  const expiryDays = Math.max(
    1,
    integerSetting(params.settings, "referral.reward_expiry_days", 90),
  );
  const expiresAt = new Date(
    Date.parse(params.now) + expiryDays * 86_400_000,
  ).toISOString();

  const statements: D1PreparedStatement[] = [];
  if (params.guardOperation !== undefined) {
    const { operationId, prevReferralCount } = params.guardOperation;
    statements.push(
      env.DB.prepare(
        "INSERT INTO financial_operation_guards (operation_id, guard_name, passed, created_at) VALUES (?, 'REFERRAL_QUALIFICATION_ELIGIBLE', CASE WHEN EXISTS (SELECT 1 FROM referral_redemptions WHERE id = ? AND referred_wash_job_id = ? AND status = 'PENDING') THEN 1 ELSE 0 END, ?)",
      ).bind(operationId, params.referralRedemptionId, params.jobId, params.now),
      env.DB.prepare(
        "UPDATE referral_redemptions SET status = 'REWARD_ISSUED', qualified_at = ?, reward_amount_minor = ? WHERE id = ? AND referred_wash_job_id = ? AND status = 'PENDING'",
      ).bind(params.now, rewardAmount, params.referralRedemptionId, params.jobId),
      env.DB.prepare(
        "INSERT INTO financial_operation_guards (operation_id, guard_name, passed, created_at) VALUES (?, 'REFERRAL_QUALIFICATION_APPLIED', CASE WHEN EXISTS (SELECT 1 FROM referral_redemptions WHERE id = ? AND referred_wash_job_id = ? AND status = 'REWARD_ISSUED' AND qualified_at = ? AND reward_amount_minor = ?) THEN 1 ELSE 0 END, ?)",
      ).bind(
        operationId,
        params.referralRedemptionId,
        params.jobId,
        params.now,
        rewardAmount,
        params.now,
      ),
      env.DB.prepare(
        "INSERT INTO referral_rewards (id, organization_id, customer_id, referral_redemption_id, status, original_amount_minor, remaining_amount_minor, earned_at, available_from, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'AVAILABLE', ?, ?, ?, ?, ?, ?, ?)",
      ).bind(
        rewardId,
        params.auth.organizationId,
        params.referrerCustomerId,
        params.referralRedemptionId,
        rewardAmount,
        rewardAmount,
        params.now,
        params.now,
        expiresAt,
        params.now,
        params.now,
      ),
      env.DB.prepare(
        "INSERT INTO referral_reward_transactions (id, referral_reward_id, customer_id, wash_job_id, transaction_type, amount_minor, balance_after_minor, performed_by_user_id, created_at) VALUES (?, ?, ?, ?, 'EARN', ?, ?, ?, ?)",
      ).bind(
        crypto.randomUUID(),
        rewardId,
        params.referrerCustomerId,
        params.jobId,
        rewardAmount,
        rewardAmount,
        params.auth.userId,
        params.now,
      ),
      env.DB.prepare(
        "UPDATE referral_codes SET successful_referrals_cached = successful_referrals_cached + 1, updated_at = ? WHERE customer_id = ? AND organization_id = ?",
      ).bind(params.now, params.referrerCustomerId, params.auth.organizationId),
      env.DB.prepare(
        `INSERT INTO financial_operation_guards (operation_id, guard_name, passed, created_at)
         VALUES (?, 'REFERRAL_REWARD_CREATED',
           CASE WHEN EXISTS (SELECT 1 FROM referral_rewards WHERE id = ? AND organization_id = ? AND customer_id = ? AND referral_redemption_id = ? AND status = 'AVAILABLE' AND original_amount_minor = ?) THEN 1 ELSE 0 END, ?)`,
      ).bind(
        operationId,
        rewardId,
        params.auth.organizationId,
        params.referrerCustomerId,
        params.referralRedemptionId,
        rewardAmount,
        params.now,
      ),
      env.DB.prepare(
        `INSERT INTO financial_operation_guards (operation_id, guard_name, passed, created_at)
         VALUES (?, 'REFERRAL_EARN_TRANSACTION_CREATED',
           CASE WHEN EXISTS (SELECT 1 FROM referral_reward_transactions WHERE referral_reward_id = ? AND wash_job_id = ? AND transaction_type = 'EARN' AND amount_minor = ?) THEN 1 ELSE 0 END, ?)`,
      ).bind(operationId, rewardId, params.jobId, rewardAmount, params.now),
      env.DB.prepare(
        "INSERT INTO financial_operation_guards (operation_id, guard_name, passed, created_at) VALUES (?, 'REFERRAL_COUNT_INCREMENT_APPLIED', CASE WHEN EXISTS (SELECT 1 FROM referral_codes WHERE customer_id = ? AND organization_id = ? AND successful_referrals_cached = ?) THEN 1 ELSE 0 END, ?)",
      ).bind(
        operationId,
        params.referrerCustomerId,
        params.auth.organizationId,
        prevReferralCount + 1,
        params.now,
      ),
    );
    return statements;
  }

  if (params.guardJobVersion !== undefined) {
    statements.push(
      env.DB.prepare(
        "UPDATE referral_redemptions SET status = 'REWARD_ISSUED', qualified_at = ?, reward_amount_minor = ? WHERE id = ? AND status IN ('PENDING', 'QUALIFIED') AND EXISTS (SELECT 1 FROM wash_jobs WHERE id = ? AND status = 'COMPLETED' AND version = ?)",
      ).bind(
        params.now,
        rewardAmount,
        params.referralRedemptionId,
        params.jobId,
        params.guardJobVersion,
      ),
      env.DB.prepare(
        `INSERT INTO referral_rewards (id, organization_id, customer_id, referral_redemption_id, status, original_amount_minor, remaining_amount_minor, earned_at, available_from, expires_at, created_at, updated_at)
         SELECT ?, ?, ?, ?, 'AVAILABLE', ?, ?, ?, ?, ?, ?, ?
         FROM wash_jobs WHERE id = ? AND status = 'COMPLETED' AND version = ?`,
      ).bind(
        rewardId,
        params.auth.organizationId,
        params.referrerCustomerId,
        params.referralRedemptionId,
        rewardAmount,
        rewardAmount,
        params.now,
        params.now,
        expiresAt,
        params.now,
        params.now,
        params.jobId,
        params.guardJobVersion,
      ),
      env.DB.prepare(
        `INSERT INTO referral_reward_transactions (id, referral_reward_id, customer_id, wash_job_id, transaction_type, amount_minor, balance_after_minor, performed_by_user_id, created_at)
         SELECT ?, ?, ?, ?, 'EARN', ?, ?, ?, ?
         FROM wash_jobs WHERE id = ? AND status = 'COMPLETED' AND version = ?`,
      ).bind(
        crypto.randomUUID(),
        rewardId,
        params.referrerCustomerId,
        params.jobId,
        rewardAmount,
        rewardAmount,
        params.auth.userId,
        params.now,
        params.jobId,
        params.guardJobVersion,
      ),
      env.DB.prepare(
        "UPDATE referral_codes SET successful_referrals_cached = successful_referrals_cached + 1, updated_at = ? WHERE customer_id = ? AND organization_id = ? AND EXISTS (SELECT 1 FROM wash_jobs WHERE id = ? AND status = 'COMPLETED' AND version = ?)",
      ).bind(
        params.now,
        params.referrerCustomerId,
        params.auth.organizationId,
        params.jobId,
        params.guardJobVersion,
      ),
    );
    return statements;
  }

  statements.push(
    env.DB.prepare(
      "UPDATE referral_redemptions SET status = 'REWARD_ISSUED', qualified_at = ?, reward_amount_minor = ? WHERE id = ? AND status IN ('PENDING', 'QUALIFIED')",
    ).bind(params.now, rewardAmount, params.referralRedemptionId),
    env.DB.prepare(
      `INSERT INTO referral_rewards (id, organization_id, customer_id, referral_redemption_id, status, original_amount_minor, remaining_amount_minor, earned_at, available_from, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'AVAILABLE', ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      rewardId,
      params.auth.organizationId,
      params.referrerCustomerId,
      params.referralRedemptionId,
      rewardAmount,
      rewardAmount,
      params.now,
      params.now,
      expiresAt,
      params.now,
      params.now,
    ),
    env.DB.prepare(
      "INSERT INTO referral_reward_transactions (id, referral_reward_id, customer_id, wash_job_id, transaction_type, amount_minor, balance_after_minor, performed_by_user_id, created_at) VALUES (?, ?, ?, ?, 'EARN', ?, ?, ?, ?)",
    ).bind(
      crypto.randomUUID(),
      rewardId,
      params.referrerCustomerId,
      params.jobId,
      rewardAmount,
      rewardAmount,
      params.auth.userId,
      params.now,
    ),
    env.DB.prepare(
      "UPDATE referral_codes SET successful_referrals_cached = successful_referrals_cached + 1, updated_at = ? WHERE customer_id = ? AND organization_id = ?",
    ).bind(params.now, params.referrerCustomerId, params.auth.organizationId),
  );
  return statements;
}
