import { describe, expect, it } from "vitest";

import {
  clampWashCardStampsRequired,
  clampWashCardValidityDays,
  computeWashCardProgress,
  formatWashCardWhatsAppBlock,
  validateWashCardRedemption,
  type WashCardConfig,
} from "./wash-cards";

const baseConfig: WashCardConfig = {
  enabled: true,
  stampsRequired: 5,
  validityDays: 90,
  rewardServiceId: "svc-foam",
  rewardServiceName: "Foam Wash",
  allowStacking: false,
};

describe("wash card domain logic", () => {
  it("clamps stamps required and validity days safely", () => {
    expect(clampWashCardStampsRequired(1)).toBe(2);
    expect(clampWashCardStampsRequired(50)).toBe(20);
    expect(clampWashCardStampsRequired(Number.NaN)).toBe(5);
    expect(clampWashCardValidityDays(1)).toBe(7);
    expect(clampWashCardValidityDays(999)).toBe(365);
    expect(clampWashCardValidityDays(Number.NaN)).toBe(90);
  });

  it("computes progress for active, one-away, ready, and expired cards", () => {
    const now = "2026-08-10T10:00:00.000Z";
    const oneAway = computeWashCardProgress(
      {
        status: "ACTIVE",
        stampsEarned: 4,
        stampsRequired: 5,
        rewardServiceName: "Foam Wash",
        expiresAt: "2026-11-01T00:00:00.000Z",
      },
      now,
    );
    expect(oneAway.stampsRemaining).toBe(1);
    expect(oneAway.isOneAway).toBe(true);
    expect(oneAway.isReady).toBe(false);
    expect(oneAway.emojiBar).toBe("✅✅✅✅⬜");
    expect(oneAway.headline).toBe("1 more wash, then Foam Wash FREE");

    const ready = computeWashCardProgress(
      {
        status: "REWARD_READY",
        stampsEarned: 5,
        stampsRequired: 5,
        rewardServiceName: "Foam Wash",
        expiresAt: "2026-11-01T00:00:00.000Z",
      },
      now,
    );
    expect(ready.isReady).toBe(true);
    expect(ready.isOneAway).toBe(false);
    expect(ready.emojiBar).toBe("✅✅✅✅✅🎁");
    expect(ready.headline).toBe("Card full! Foam Wash FREE ready");

    const expired = computeWashCardProgress(
      {
        status: "REWARD_READY",
        stampsEarned: 5,
        stampsRequired: 5,
        rewardServiceName: "Foam Wash",
        expiresAt: "2026-08-01T00:00:00.000Z",
      },
      now,
    );
    expect(expired.isExpired).toBe(true);
    expect(expired.isReady).toBe(false);
    expect(expired.status).toBe("EXPIRED");
  });

  it("validates wash card redemption rules and caps discount at subtotal", () => {
    const now = "2026-08-10T10:00:00.000Z";
    const readyCard = {
      status: "REWARD_READY" as const,
      stampsEarned: 5,
      stampsRequired: 5,
      rewardServiceName: "Foam Wash",
      expiresAt: "2026-11-01T00:00:00.000Z",
    };

    expect(
      validateWashCardRedemption(readyCard, { ...baseConfig, enabled: false }, {
        nowIso: now,
        subtotalMinor: 55000,
        rewardServicePriceMinor: 55000,
        hasOtherBenefits: false,
      }),
    ).toEqual({ valid: false, reason: "WASH_CARD_DISABLED" });

    expect(
      validateWashCardRedemption(readyCard, baseConfig, {
        nowIso: now,
        subtotalMinor: 55000,
        rewardServicePriceMinor: 55000,
        hasOtherBenefits: true,
      }),
    ).toEqual({ valid: false, reason: "WASH_CARD_STACKING_NOT_ALLOWED" });

    expect(
      validateWashCardRedemption(readyCard, baseConfig, {
        nowIso: "2026-12-01T00:00:00.000Z",
        subtotalMinor: 55000,
        rewardServicePriceMinor: 55000,
        hasOtherBenefits: false,
      }),
    ).toEqual({ valid: false, reason: "WASH_CARD_EXPIRED" });

    expect(
      validateWashCardRedemption(readyCard, baseConfig, {
        nowIso: now,
        subtotalMinor: 40000,
        rewardServicePriceMinor: 55000,
        hasOtherBenefits: false,
      }),
    ).toEqual({ valid: true, discountMinor: 40000 });
  });

  it("formats WhatsApp progress block with expiry", () => {
    const progress = computeWashCardProgress(
      {
        status: "ACTIVE",
        stampsEarned: 4,
        stampsRequired: 5,
        rewardServiceName: "Foam Wash",
        expiresAt: "2026-11-30T00:00:00.000Z",
      },
      "2026-08-10T10:00:00.000Z",
    );
    const block = formatWashCardWhatsAppBlock(progress);
    expect(block).toContain("Wash Card: ✅✅✅✅⬜");
    expect(block).toContain("1 more wash, then Foam Wash FREE (till 30 Nov)");
  });
});
