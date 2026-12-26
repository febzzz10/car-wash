import { Check, Gift, MessageCircle } from "lucide-react";
import { useState } from "react";

import { useToast } from "./toast";
import { Button } from "./ui";
import { api } from "../lib/api";

export interface WashCardProgressDto {
  readonly status: "ACTIVE" | "REWARD_READY" | "REDEEMED" | "EXPIRED";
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

export interface WashCardDto {
  readonly id: string;
  readonly vehicle_id: string;
  readonly customer_id: string;
  readonly status: "ACTIVE" | "REWARD_READY" | "REDEEMED" | "EXPIRED";
  readonly stamps_earned: number;
  readonly stamps_required: number;
  readonly reward_service_id: string | null;
  readonly reward_service_name_snapshot: string;
  readonly started_at: string;
  readonly expires_at: string;
  readonly registration_number?: string;
  readonly make?: string | null;
  readonly model?: string | null;
  readonly progress: WashCardProgressDto;
}

function shortDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
  }).format(new Date(ms));
}

export function WashCardWidget({
  cardId,
  vehicleRegistration,
  progress,
  showSendButton = true,
}: {
  readonly cardId: string;
  readonly vehicleRegistration: string;
  readonly progress: WashCardProgressDto;
  readonly showSendButton?: boolean;
}) {
  const toast = useToast();
  const [sending, setSending] = useState(false);

  async function sendWhatsApp() {
    setSending(true);
    try {
      const res = await api<{ readonly whatsappUrl: string | null }>(
        `/wash-cards/${cardId}/whatsapp-action`,
      );
      if (res.whatsappUrl === null) {
        toast.error("No valid phone number is saved for this customer.");
        return;
      }
      window.open(res.whatsappUrl, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to open WhatsApp message.",
      );
    } finally {
      setSending(false);
    }
  }

  const slots = Array.from({ length: progress.stampsRequired }, (_, idx) => {
    const filled = idx < progress.stampsEarned;
    return (
      <span
        aria-label={filled ? `Stamp ${idx + 1} earned` : `Stamp ${idx + 1} empty`}
        className={`wash-card__slot ${filled ? "wash-card__slot--filled" : ""}`}
        key={idx}
      >
        {filled ? <Check size={14} strokeWidth={3} /> : null}
      </span>
    );
  });

  const expiryText = shortDate(progress.expiresAt);

  return (
    <div
      className={`wash-card ${progress.isReady ? "wash-card--ready" : ""} ${progress.isExpired ? "wash-card--expired" : ""}`}
      data-testid="wash-card-widget"
    >
      <div className="wash-card__header">
        <div>
          <span className="wash-card__title">Wash card</span>
          {expiryText ? (
            <span className="wash-card__expiry">
              {progress.isExpired
                ? `Expired ${expiryText}`
                : `Valid till ${expiryText}`}
            </span>
          ) : null}
        </div>
        <span className="wash-card__reg identifier">{vehicleRegistration}</span>
      </div>

      <div aria-label="Wash card stamps" className="wash-card__stamps">
        {slots}
        <span
          aria-label="Free wash reward"
          className={`wash-card__slot wash-card__slot--gift ${progress.isReady ? "wash-card__slot--gift-ready" : ""}`}
        >
          <Gift size={15} />
        </span>
      </div>

      <p className="wash-card__headline">{progress.headline}</p>

      {showSendButton && !progress.isExpired ? (
        <div className="wash-card__actions">
          <Button
            busy={sending}
            className="wash-card__send-btn"
            onClick={() => void sendWhatsApp()}
            tone="secondary"
            type="button"
          >
            <MessageCircle size={15} />
            Send card on WhatsApp
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function WashCardMiniBanner({
  progress,
}: {
  readonly progress: WashCardProgressDto;
}) {
  if (progress.isExpired) return null;
  return (
    <div
      className={`wash-card-banner ${progress.isReady ? "wash-card-banner--ready" : ""}`}
      data-testid="wash-card-mini-banner"
    >
      <span className="wash-card-banner__bar" aria-hidden="true">
        {progress.emojiBar}
      </span>
      <span className="wash-card-banner__text">
        <strong>Wash card:</strong> {progress.headline}
        {progress.isReady ? " (apply at Record Payment)" : ""}
      </span>
    </div>
  );
}
