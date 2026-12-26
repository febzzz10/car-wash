import { LogOut, MapPin, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { useAuth } from "../auth";
import { useToast } from "./toast";
import { Button } from "./ui";

export function StaffLocationGate() {
  const { logout, recordLoginLocation, user } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attemptedAutoPrompt = useRef(false);
  const inFlight = useRef(false);

  const captureLocation = useCallback(() => {
    if (inFlight.current) return;
    if (!("geolocation" in navigator)) {
      setError("Location services are not available in this browser.");
      return;
    }

    inFlight.current = true;
    setBusy(true);
    setError(null);

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          if (recordLoginLocation === undefined) {
            throw new Error("Login location service is unavailable.");
          }
          const place = await recordLoginLocation(
            position.coords.latitude,
            position.coords.longitude,
          );
          toast.success(
            place
              ? `Login location recorded: ${place}`
              : "Login location recorded.",
          );
        } catch (failure) {
          setError(
            failure instanceof Error && failure.message.trim().length > 0
              ? failure.message
              : "Unable to determine a readable place. Please try again.",
          );
        } finally {
          inFlight.current = false;
          setBusy(false);
        }
      },
      (failure) => {
        setError(
          failure.code === failure.PERMISSION_DENIED
            ? "Location permission is required to sign in. Please allow location access in your browser and try again."
            : "Unable to capture your location. Please try again.",
        );
        inFlight.current = false;
        setBusy(false);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
    );
  }, [recordLoginLocation, toast]);

  useEffect(() => {
    if (attemptedAutoPrompt.current) return;
    attemptedAutoPrompt.current = true;
    captureLocation();
  }, [captureLocation]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await logout();
    } catch (failure) {
      toast.error(
        failure instanceof Error ? failure.message : "Could not sign out.",
      );
      setSigningOut(false);
    }
  }

  return (
    <main className="location-gate">
      <section className="location-gate__card">
        <div className="location-gate__brand">
          <span className="brand__mark">W</span>
          <strong>WashPro</strong>
        </div>
        <div className="location-gate__icon" aria-hidden="true">
          <MapPin size={28} />
        </div>
        <p className="eyebrow">Shift check-in</p>
        <h1>Confirm your login location</h1>
        <p className="location-gate__copy">
          Hi {user?.fullName.split(" ")[0] ?? "team"}, share your current
          location to finish signing in. Your manager will see the readable
          place name and login time on the admin page.
        </p>

        {busy ? (
          <p className="location-gate__status" role="status">
            Capturing your location…
          </p>
        ) : null}

        {error === null ? null : (
          <div className="form-alert" role="alert">
            {error}
          </div>
        )}

        <div className="location-gate__actions">
          <Button
            busy={busy}
            disabled={signingOut}
            onClick={captureLocation}
            type="button"
          >
            <MapPin size={17} />
            {error === null ? "Share location" : "Try again"}
          </Button>
          <Button
            busy={signingOut}
            disabled={busy}
            onClick={() => void handleSignOut()}
            tone="secondary"
            type="button"
          >
            <LogOut size={17} />
            Sign out
          </Button>
        </div>

        <div className="location-gate__privacy">
          <ShieldCheck size={16} />
          <span>Only the readable place name is saved — not exact GPS coordinates.</span>
        </div>
      </section>
    </main>
  );
}
