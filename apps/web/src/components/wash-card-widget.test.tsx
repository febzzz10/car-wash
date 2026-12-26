import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  WashCardMiniBanner,
  WashCardWidget,
  type WashCardProgressDto,
} from "./wash-card-widget";

const mockApi = vi.fn();
vi.mock("../lib/api", () => ({
  api: (...args: unknown[]) => mockApi(...args),
}));

const mockToastError = vi.fn();
vi.mock("./toast", () => ({
  useToast: () => ({
    error: mockToastError,
    success: vi.fn(),
  }),
}));

const activeProgress: WashCardProgressDto = {
  status: "ACTIVE",
  stampsEarned: 4,
  stampsRequired: 5,
  stampsRemaining: 1,
  isReady: false,
  isExpired: false,
  isOneAway: true,
  rewardServiceName: "Foam Wash",
  expiresAt: "2026-11-30T00:00:00.000Z",
  headline: "1 more wash, then Foam Wash FREE",
  emojiBar: "✅✅✅✅⬜",
};

describe("WashCardWidget & WashCardMiniBanner", () => {
  afterEach(() => {
    cleanup();
  });
  it("renders stamps, vehicle registration, and opens WhatsApp on click", async () => {
    mockApi.mockResolvedValueOnce({
      whatsappUrl: "https://wa.me/919876543207?text=Wash%20Card",
    });
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    render(
      <WashCardWidget
        cardId="card-1"
        progress={activeProgress}
        vehicleRegistration="KL 07 CD 4412"
      />,
    );

    expect(screen.getByText("KL 07 CD 4412")).toBeTruthy();
    expect(screen.getByText("1 more wash, then Foam Wash FREE")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /send card on whatsapp/i }));

    await waitFor(() => {
      expect(mockApi).toHaveBeenCalledWith("/wash-cards/card-1/whatsapp-action");
      expect(openSpy).toHaveBeenCalledWith(
        "https://wa.me/919876543207?text=Wash%20Card",
        "_blank",
        "noopener,noreferrer",
      );
    });
    openSpy.mockRestore();
  });

  it("renders WashCardMiniBanner for active/ready cards and hides when expired", () => {
    const { rerender } = render(<WashCardMiniBanner progress={activeProgress} />);
    expect(screen.getByTestId("wash-card-mini-banner")).toBeTruthy();
    expect(screen.getByText(/1 more wash, then Foam Wash FREE/)).toBeTruthy();

    rerender(
      <WashCardMiniBanner
        progress={{ ...activeProgress, isExpired: true, status: "EXPIRED" }}
      />,
    );
    expect(screen.queryByTestId("wash-card-mini-banner")).toBeNull();
  });
});
