import { Gift, MessageCircle, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { useAuth } from "../auth";
import { useToast } from "../components/toast";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonRows,
} from "../components/ui";
import type { WashCardDto } from "../components/wash-card-widget";
import { useApiData } from "../hooks/use-api-data";
import { api } from "../lib/api";

interface FollowUpRow extends WashCardDto {
  readonly customer_name: string;
  readonly customer_phone_snapshot: string;
  readonly registration_number: string;
}

interface WashCardFollowUpsPayload {
  readonly config: {
    readonly enabled: boolean;
    readonly stampsRequired: number;
    readonly validityDays: number;
    readonly rewardServiceName: string;
  };
  readonly ready: readonly FollowUpRow[];
  readonly oneAway: readonly FollowUpRow[];
}

function shortDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
  }).format(new Date(ms));
}

export default function WashCardsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const state = useApiData<WashCardFollowUpsPayload>("/wash-cards/follow-ups");
  const [tab, setTab] = useState<"ready" | "oneAway">("ready");
  const [sendingId, setSendingId] = useState<string | null>(null);

  async function sendCard(cardId: string) {
    setSendingId(cardId);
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
      setSendingId(null);
    }
  }

  const readyList = state.data?.ready ?? [];
  const oneAwayList = state.data?.oneAway ?? [];
  const activeList = tab === "ready" ? readyList : oneAwayList;

  return (
    <div className="page-stack">
      <PageHeader
        actions={
          <Button
            onClick={() => void state.reload()}
            tone="secondary"
            type="button"
          >
            <RefreshCw size={15} />
            Refresh
          </Button>
        }
        eyebrow="Loyalty & follow-ups"
        title="Wash cards"
      />

      {state.error !== null ? (
        <ErrorState
          message={state.error}
          onRetry={() => void state.reload()}
        />
      ) : null}

      {state.loading ? (
        <Card>
          <SkeletonRows count={5} />
        </Card>
      ) : state.data !== null && !state.data.config.enabled ? (
        <Card>
          <EmptyState
            action={
              user?.role === "ADMIN" ? (
                <Link className="button button--primary" to="/settings">
                  Enable in Business settings
                </Link>
              ) : undefined
            }
            icon={Gift}
            message="Turn on Wash Card in Business settings to automatically award stamps on paid washes and track free-wash reminders here."
            title="Wash Card is currently disabled"
          />
        </Card>
      ) : (
        <Card>
          <div className="segmented-tabs" role="tablist">
            <button
              aria-selected={tab === "ready"}
              className={`segmented-tab ${tab === "ready" ? "segmented-tab--active" : ""}`}
              onClick={() => setTab("ready")}
              role="tab"
              type="button"
            >
              Free wash ready ({readyList.length})
            </button>
            <button
              aria-selected={tab === "oneAway"}
              className={`segmented-tab ${tab === "oneAway" ? "segmented-tab--active" : ""}`}
              onClick={() => setTab("oneAway")}
              role="tab"
              type="button"
            >
              1 wash away ({oneAwayList.length})
            </button>
          </div>

          {activeList.length === 0 ? (
            <EmptyState
              icon={Gift}
              message={
                tab === "ready"
                  ? "No vehicles currently have a full Wash Card waiting to be redeemed."
                  : "No vehicles are currently 1 wash away from completing their Wash Card."
              }
              title={
                tab === "ready"
                  ? "No ready Wash Cards"
                  : "No cards 1 wash away"
              }
            />
          ) : (
            <div className="wash-card-followups">
              {activeList.map((item) => (
                <div className="wash-card-followup-row" key={item.id}>
                  <div className="wash-card-followup-row__info">
                    <div className="wash-card-followup-row__top">
                      <Link
                        className="wash-card-followup-row__name"
                        to={`/customers/${item.customer_id}`}
                      >
                        {item.customer_name}
                      </Link>
                      <span className="identifier wash-card-followup-row__reg">
                        {item.registration_number}
                      </span>
                    </div>
                    <div className="wash-card-followup-row__meta">
                      <span>{item.customer_phone_snapshot}</span>
                      <span>·</span>
                      <span>{item.progress.emojiBar}</span>
                      <span>·</span>
                      <span>{item.progress.headline}</span>
                      <span>·</span>
                      <span>Till {shortDate(item.expires_at)}</span>
                    </div>
                  </div>
                  <Button
                    busy={sendingId === item.id}
                    onClick={() => void sendCard(item.id)}
                    tone="primary"
                    type="button"
                  >
                    <MessageCircle size={15} />
                    Send
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
