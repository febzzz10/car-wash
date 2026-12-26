import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StaffLocationGate } from "./staff-location-gate";

const recordLoginLocation =
  vi.fn<(latitude: number, longitude: number) => Promise<string | null>>();
const logout = vi.fn<() => Promise<void>>();
const toastSuccess = vi.fn<(message: string) => void>();
const toastError = vi.fn<(message: string) => void>();

vi.mock("../auth", () => ({
  useAuth: () => ({
    logout,
    recordLoginLocation,
    user: { fullName: "Arun Kumar", id: "staff-1", role: "STAFF" },
  }),
}));

vi.mock("./toast", () => ({
  useToast: () => ({
    error: toastError,
    success: toastSuccess,
  }),
}));

function mockGeolocation(
  impl: (
    success: PositionCallback,
    error?: PositionErrorCallback | null,
    options?: PositionOptions,
  ) => void,
) {
  const getCurrentPosition = vi.fn(impl);
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition },
  });
  return getCurrentPosition;
}

beforeEach(() => {
  recordLoginLocation.mockReset();
  logout.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("StaffLocationGate", () => {
  it("automatically requests geolocation and records the login location", async () => {
    recordLoginLocation.mockResolvedValue("Kochi, Ernakulam");
    const getCurrentPosition = mockGeolocation((onSuccess) => {
      onSuccess({
        coords: {
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          latitude: 9.9312,
          longitude: 76.2673,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      });
    });

    render(<StaffLocationGate />);

    await waitFor(() =>
      expect(recordLoginLocation).toHaveBeenCalledWith(9.9312, 76.2673),
    );
    expect(getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
    );
    expect(toastSuccess).toHaveBeenCalledWith(
      "Login location recorded: Kochi, Ernakulam",
    );
  });

  it("shows a permission error and supports retry and sign out", async () => {
    let calls = 0;
    mockGeolocation((onSuccess, onError) => {
      calls += 1;
      if (calls === 1) {
        onError?.({
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
          code: 1,
          message: "User denied Geolocation",
        });
        return;
      }
      onSuccess({
        coords: {
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          latitude: 9.9312,
          longitude: 76.2673,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      });
    });
    recordLoginLocation.mockResolvedValue("Kochi, Ernakulam");
    logout.mockResolvedValue(undefined);

    const user = userEvent.setup();
    render(<StaffLocationGate />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /location permission is required/i,
    );

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(recordLoginLocation).toHaveBeenCalledWith(9.9312, 76.2673),
    );

    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });

  it("shows API errors when reverse geocoding fails", async () => {
    recordLoginLocation.mockRejectedValue(
      new Error("Unable to identify the current place. Please try again."),
    );
    mockGeolocation((onSuccess) => {
      onSuccess({
        coords: {
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          latitude: 9.9312,
          longitude: 76.2673,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      });
    });

    render(<StaffLocationGate />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to identify the current place. Please try again.",
    );
  });
});
