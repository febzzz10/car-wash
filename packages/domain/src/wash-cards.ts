import type { WashCardStatus } from "@washpro/contracts";

export interface WashCardConfig {
  readonly enabled: boolean;
  readonly stampsRequired: number;
  readonly validityDays: number;
  readonly rewardServiceId: string | null;
  readonly rewardServiceName: string;
  readonly allowStacking: boolean;
}

export interface WashCardSnapshot {
  readonly status: WashCardStatus;
  readonly stampsEarned: number;
  readonly stampsRequired: number;
  readonly rewardServiceName: string;
  readonly expiresAt: string;
}

export interface WashCardProgress {
  readonly status: WashCardStatus;
  readonly stampsEarned: number;
  readonly stampsRequired: number;
  readonly stampsRemaining: number;
  readonly isReady: boolean;
  readonly isExpired: boolean;
  readonly isOneAway: boolean;
  readonly rewardServiceName: string;
  readonly expiresAt: string;
  readonly headline: string;
  readonly emojiBar: string;
}

export type WashCardValidationResult =
  | { readonly valid: true; readonly discountMinor: number }
  | {
      readonly valid: false;
      readonly reason:
        | "WASH_CARD_DISABLED"
        | "WASH_CARD_NOT_ELIGIBLE"
        | "WASH_CARD_EXPIRED"
        | "WASH_CARD_STACKING_NOT_ALLOWED";
    };

export function clampWashCardStampsRequired(value: number): number {
  if (!Number.isFinite(value)) return 5;
  return Math.max(2, Math.min(20, Math.round(value)));
}

export function clampWashCardValidityDays(value: number): number {
  if (!Number.isFinite(value)) return 90;
  return Math.max(7, Math.min(365, Math.round(value)));
}

export function computeWashCardProgress(
  card: WashCardSnapshot,
  nowIso: string,
): WashCardProgress {
  const isExpired =
    card.status === "EXPIRED" ||
    ((card.status === "ACTIVE" || card.status === "REWARD_READY") &&
      Date.parse(card.expiresAt) < Date.parse(nowIso));
  const stampsEarned = Math.max(
    0,
    Math.min(card.stampsRequired, card.stampsEarned),
  );
  const stampsRemaining = Math.max(0, card.stampsRequired - stampsEarned);
  const isReady = !isExpired && card.status === "REWARD_READY";
  const isOneAway = !isExpired && card.status === "ACTIVE" && stampsRemaining === 1;
  const effectiveStatus: WashCardStatus = isExpired ? "EXPIRED" : card.status;
  const serviceLabel = card.rewardServiceName.trim() || "Wash";

  const filled = "✅".repeat(stampsEarned);
  const empty = "⬜".repeat(stampsRemaining);
  const emojiBar = isReady ? `${filled}🎁` : `${filled}${empty}`;

  let headline: string;
  if (effectiveStatus === "EXPIRED") {
    headline = `Card expired — next paid wash starts a new card`;
  } else if (effectiveStatus === "REDEEMED") {
    headline = `${serviceLabel} FREE redeemed`;
  } else if (isReady) {
    headline = `Card full! ${serviceLabel} FREE ready`;
  } else if (stampsRemaining === 1) {
    headline = `1 more wash, then ${serviceLabel} FREE`;
  } else {
    headline = `${stampsRemaining} more washes, then ${serviceLabel} FREE`;
  }

  return {
    status: effectiveStatus,
    stampsEarned,
    stampsRequired: card.stampsRequired,
    stampsRemaining,
    isReady,
    isExpired,
    isOneAway,
    rewardServiceName: serviceLabel,
    expiresAt: card.expiresAt,
    headline,
    emojiBar,
  };
}

export function validateWashCardRedemption(
  card: WashCardSnapshot | null,
  config: WashCardConfig,
  context: {
    readonly nowIso: string;
    readonly subtotalMinor: number;
    readonly rewardServicePriceMinor: number;
    readonly hasOtherBenefits: boolean;
  },
): WashCardValidationResult {
  if (!config.enabled) {
    return { valid: false, reason: "WASH_CARD_DISABLED" };
  }
  if (card === null || card.status !== "REWARD_READY") {
    return { valid: false, reason: "WASH_CARD_NOT_ELIGIBLE" };
  }
  if (Date.parse(card.expiresAt) < Date.parse(context.nowIso)) {
    return { valid: false, reason: "WASH_CARD_EXPIRED" };
  }
  if (!config.allowStacking && context.hasOtherBenefits) {
    return { valid: false, reason: "WASH_CARD_STACKING_NOT_ALLOWED" };
  }
  const discountMinor = Math.max(
    0,
    Math.min(context.subtotalMinor, context.rewardServicePriceMinor),
  );
  return { valid: true, discountMinor };
}

export function formatWashCardExpiryShort(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(ms));
}

export function formatWashCardWhatsAppBlock(
  progress: WashCardProgress,
): string {
  const expiry = formatWashCardExpiryShort(progress.expiresAt);
  const till = expiry ? ` (till ${expiry})` : "";
  return `Wash Card: ${progress.emojiBar}\n${progress.headline}${till}`;
}
