import { ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "../auth";
import type { AuthUser } from "../types";
import { useToast } from "./toast";

const PROTECTED_CLASS = "staff-screen-protected";
const FLASH_DURATION_MS = 1_500;
const TOAST_THROTTLE_MS = 3_000;
const WATERMARK_REFRESH_MS = 60_000;
const WATERMARK_TILE_COUNT = 18;
const WATERMARK_TILES = Array.from(
  { length: WATERMARK_TILE_COUNT },
  (_, index) => index,
);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  ) {
    return true;
  }
  return (
    target.closest("input, textarea, select, [contenteditable='true']") !== null
  );
}

function formatWatermarkTimestamp(date: Date): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
      minute: "2-digit",
      month: "short",
      year: "numeric",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ");
  }
}

function buildWatermarkLabel(user: AuthUser, now: Date): string {
  const fullName = user.fullName.trim();
  const username = user.username?.trim() ?? "";
  const identity =
    username.length > 0 && username.toLowerCase() !== fullName.toLowerCase()
      ? `${fullName} (${username})`
      : fullName;
  return `${identity} · ${formatWatermarkTimestamp(now)}`;
}

function clearClipboardBestEffort(): void {
  if (typeof navigator === "undefined") return;
  const writeText = navigator.clipboard?.writeText;
  if (typeof writeText === "function") {
    void writeText.call(navigator.clipboard, "").catch(() => undefined);
  }
}

export function StaffScreenGuard() {
  const { user } = useAuth();
  const toast = useToast();
  const isStaff = user !== null && user.role === "STAFF";

  const [hiddenForPrivacy, setHiddenForPrivacy] = useState(false);
  const [watermarkNow, setWatermarkNow] = useState(() => new Date());
  const lastToastAtRef = useRef<number>(0);
  const flashTimerRef = useRef<number | null>(null);
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const watermarkLabel = useMemo(() => {
    if (!isStaff || user === null) return "";
    return buildWatermarkLabel(user, watermarkNow);
  }, [isStaff, user, watermarkNow]);

  useEffect(() => {
    if (!isStaff) {
      document.documentElement.classList.remove(PROTECTED_CLASS);
      setHiddenForPrivacy(false);
      return;
    }

    const root = document.documentElement;
    root.classList.add(PROTECTED_CLASS);
    setHiddenForPrivacy(document.visibilityState === "hidden");

    const clearFlashTimer = () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
    };

    const showThrottledWarning = (message: string) => {
      const now = Date.now();
      if (now - lastToastAtRef.current < TOAST_THROTTLE_MS) return;
      lastToastAtRef.current = now;
      toastRef.current.error(message);
    };

    const triggerFlashShield = () => {
      clearFlashTimer();
      setHiddenForPrivacy(true);
      flashTimerRef.current = window.setTimeout(() => {
        flashTimerRef.current = null;
        setHiddenForPrivacy(document.visibilityState === "hidden");
      }, FLASH_DURATION_MS);
    };

    const onVisibilityChange = () => {
      clearFlashTimer();
      setHiddenForPrivacy(document.visibilityState === "hidden");
    };

    const onBeforePrint = () => {
      clearFlashTimer();
      setHiddenForPrivacy(true);
    };

    const onAfterPrint = () => {
      clearFlashTimer();
      setHiddenForPrivacy(document.visibilityState === "hidden");
    };

    const onContextMenu = (event: MouseEvent) => {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
    };

    const onDragStart = (event: DragEvent) => {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
    };

    const onCopyOrCut = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      showThrottledWarning(
        "Copying screen content is disabled for staff accounts.",
      );
    };

    const handleBlockedShortcut = (event: KeyboardEvent) => {
      const key = event.key;
      const lower = key.toLowerCase();

      if (key === "PrintScreen") {
        event.preventDefault();
        clearClipboardBestEffort();
        triggerFlashShield();
        showThrottledWarning("Screenshots are disabled for staff accounts.");
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.shiftKey && lower === "s") {
        event.preventDefault();
        clearClipboardBestEffort();
        triggerFlashShield();
        showThrottledWarning("Screenshots are disabled for staff accounts.");
        return;
      }

      if (
        event.metaKey &&
        event.shiftKey &&
        (key === "3" || key === "4" || key === "5")
      ) {
        event.preventDefault();
        clearClipboardBestEffort();
        triggerFlashShield();
        showThrottledWarning("Screenshots are disabled for staff accounts.");
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        (lower === "p" || (!event.shiftKey && lower === "s"))
      ) {
        event.preventDefault();
        showThrottledWarning(
          "Printing and saving pages are disabled for staff accounts.",
        );
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("afterprint", onAfterPrint);
    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("dragstart", onDragStart);
    document.addEventListener("copy", onCopyOrCut);
    document.addEventListener("cut", onCopyOrCut);
    window.addEventListener("keydown", handleBlockedShortcut);
    window.addEventListener("keyup", handleBlockedShortcut);

    const intervalId = window.setInterval(() => {
      setWatermarkNow(new Date());
    }, WATERMARK_REFRESH_MS);

    return () => {
      clearFlashTimer();
      window.clearInterval(intervalId);
      root.classList.remove(PROTECTED_CLASS);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", onAfterPrint);
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("dragstart", onDragStart);
      document.removeEventListener("copy", onCopyOrCut);
      document.removeEventListener("cut", onCopyOrCut);
      window.removeEventListener("keydown", handleBlockedShortcut);
      window.removeEventListener("keyup", handleBlockedShortcut);
    };
  }, [isStaff]);

  if (!isStaff) return null;

  return (
    <>
      <div
        aria-hidden="true"
        className="staff-watermark"
        data-testid="staff-watermark"
      >
        {WATERMARK_TILES.map((index) => (
          <span className="staff-watermark__tile" key={index}>
            {watermarkLabel}
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="staff-print-block">
        Printing and saving as PDF are disabled for staff accounts.
      </div>
      {hiddenForPrivacy ? (
        <div
          className="staff-privacy-shield"
          data-testid="staff-privacy-shield"
          role="status"
        >
          <ShieldAlert aria-hidden="true" size={32} />
          <strong>Screen hidden for privacy</strong>
          <p>Return to WashPro to continue.</p>
        </div>
      ) : null}
    </>
  );
}
