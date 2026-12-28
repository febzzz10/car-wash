import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SettingsPage from "./settings";

vi.mock("../lib/api", () => ({
  api: vi.fn(),
  jsonBody: (value: unknown) => ({ body: JSON.stringify(value) }),
}));

vi.mock("../auth", () => ({
  useAuth: () => ({ refresh: vi.fn().mockResolvedValue(undefined) }),
}));

vi.mock("../components/toast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}));

import { api } from "../lib/api";

function settingsPayload(rows: Array<{ setting_key: string; value_text: string; value_type: string }>) {
  return {
    branch: { id: "branch-1" },
    organization: { id: "org-1" },
    settings: rows,
  };
}

const baseRows = [
  { setting_key: "business.name", value_text: "WashPro", value_type: "STRING" },
  { setting_key: "payment.default_method", value_text: "CASH", value_type: "STRING" },
  { setting_key: "payment.allow_refunds", value_text: "true", value_type: "BOOLEAN" },
];

describe("SettingsPage — payment.manual_discount_enabled", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api).mockImplementation((path: string, _init?: RequestInit) => {
      if (typeof path === "string" && path === "/settings") {
        return Promise.resolve(settingsPayload(baseRows));
      }
      return Promise.resolve({ success: true });
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the manual discount toggle with its description", async () => {
    vi.mocked(api).mockImplementation((path: string, _init?: RequestInit) => {
      if (typeof path === "string" && path === "/settings") {
        return Promise.resolve(
          settingsPayload([
            ...baseRows,
            { setting_key: "payment.manual_discount_enabled", value_text: "true", value_type: "BOOLEAN" },
          ]),
        );
      }
      return Promise.resolve({ success: true });
    });
    render(<SettingsPage />);
    await waitFor(() => {
      expect(screen.getByText("Allow manual discounts")).toBeInTheDocument();
    });
    expect(
      screen.getByText("Allow authorized users to apply a manual discount while recording a payment."),
    ).toBeInTheDocument();
  });

  it("checks the toggle when the stored value is true", async () => {
    vi.mocked(api).mockImplementation((path: string, _init?: RequestInit) => {
      if (typeof path === "string" && path === "/settings") {
        return Promise.resolve(
          settingsPayload([
            ...baseRows,
            { setting_key: "payment.manual_discount_enabled", value_text: "true", value_type: "BOOLEAN" },
          ]),
        );
      }
      return Promise.resolve({ success: true });
    });
    render(<SettingsPage />);
    await waitFor(() => {
      expect(screen.getByText("Allow manual discounts")).toBeInTheDocument();
    });
    const checkbox = screen.getByRole("checkbox", { name: /allow manual discounts/i });
    expect(checkbox).toBeChecked();
  });

  it("leaves the toggle unchecked when the stored value is false", async () => {
    vi.mocked(api).mockImplementation((path: string, _init?: RequestInit) => {
      if (typeof path === "string" && path === "/settings") {
        return Promise.resolve(
          settingsPayload([
            ...baseRows,
            { setting_key: "payment.manual_discount_enabled", value_text: "false", value_type: "BOOLEAN" },
          ]),
        );
      }
      return Promise.resolve({ success: true });
    });
    render(<SettingsPage />);
    await waitFor(() => {
      expect(screen.getByText("Allow manual discounts")).toBeInTheDocument();
    });
    const checkbox = screen.getByRole("checkbox", { name: /allow manual discounts/i });
    expect(checkbox).not.toBeChecked();
  });

  it("submits a boolean value when the toggle is changed", async () => {
    let patchBody: unknown = null;
    vi.mocked(api).mockImplementation((path: string, _init?: RequestInit) => {
      if (typeof path === "string" && path === "/settings") {
        return Promise.resolve(
          settingsPayload([
            ...baseRows,
            { setting_key: "payment.manual_discount_enabled", value_text: "true", value_type: "BOOLEAN" },
          ]),
        );
      }
      if (typeof path === "string" && path === "/settings/business") {
        patchBody = _init?.body ? JSON.parse(_init.body as string) : null;
        return Promise.resolve({ success: true });
      }
      return Promise.resolve({ success: true });
    });
    render(<SettingsPage />);
    await waitFor(() => {
      expect(screen.getByText("Allow manual discounts")).toBeInTheDocument();
    });
    const checkbox = screen.getByRole("checkbox", { name: /allow manual discounts/i });
    fireEvent.click(checkbox);
    const currencyInput = screen.getByPlaceholderText("INR") as HTMLInputElement;
    fireEvent.change(currencyInput, { target: { value: "INR" } });
    const form = document.querySelector("form")!;
    fireEvent.submit(form);
    await waitFor(() => {
      expect(patchBody).not.toBeNull();
    });
    const settings = (patchBody as any).settings as Record<string, unknown>;
    expect(settings["payment.manual_discount_enabled"]).toBe(false);
    expect(typeof settings["payment.manual_discount_enabled"]).toBe("boolean");
  });
});

describe("SettingsPage — wash_card", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders active services from the /services payload without crashing and shows Save Wash Card", async () => {
    vi.mocked(api).mockImplementation((path: string) => {
      if (path === "/settings") {
        return Promise.resolve(
          settingsPayload([
            ...baseRows,
            { setting_key: "wash_card.enabled", value_text: "false", value_type: "BOOLEAN" },
            { setting_key: "wash_card.stamps_required", value_text: "5", value_type: "INTEGER" },
            { setting_key: "wash_card.validity_days", value_text: "90", value_type: "INTEGER" },
            { setting_key: "wash_card.reward_service_id", value_text: "svc-foam", value_type: "STRING" },
            { setting_key: "wash_card.allow_stacking", value_text: "false", value_type: "BOOLEAN" },
          ]),
        );
      }
      if (path === "/services") {
        return Promise.resolve({
          prices: [],
          services: [
            { id: "svc-foam", name: "Foam Wash", is_active: 1 },
            { id: "svc-wax", name: "Wax Polish", is_active: 1 },
            { id: "svc-old", name: "Retired Wash", is_active: 0 },
          ],
          vehicleTypes: [],
        });
      }
      return Promise.resolve({ success: true });
    });

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /wash card/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /wash card/i }));

    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Foam Wash" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "Wax Polish" })).toBeInTheDocument();
    });

    expect(screen.queryByRole("option", { name: "Retired Wash" })).not.toBeInTheDocument();
    const select = screen.getByLabelText("Free reward service") as HTMLSelectElement;
    expect(select.value).toBe("svc-foam");
    expect(screen.getByRole("button", { name: /save wash card/i })).toBeInTheDocument();
  });
});

describe("SettingsPage — security R2 storage usage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders R2 storage usage summary, policy thresholds, and breakdown under Security", async () => {
    vi.mocked(api).mockImplementation((path: string) => {
      if (path === "/settings") {
        return Promise.resolve(settingsPayload(baseRows));
      }
      if (path === "/settings/storage") {
        return Promise.resolve({
          accountTotalBytes: 6_200_000_000,
          breakdown: {
            businessLogos: { bytes: 500_000, count: 2 },
            expenseReceipts: { bytes: 199_500_000, count: 14 },
            invoicePdfs: { bytes: 1_500_000_000, count: 420 },
            other: { bytes: 0, count: 0 },
            vehiclePhotos: { bytes: 4_500_000_000, count: 1200 },
          },
          freeTierBytes: 10_000_000_000,
          minProtectedAgeDays: 7,
          organizationTotalBytes: 6_200_000_000,
          targetBytes: 4_500_000_000,
          triggerBytes: 9_000_000_000,
          usagePercent: 62,
        });
      }
      return Promise.resolve({ success: true });
    });

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /security/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /security/i }));

    await waitFor(() => {
      expect(screen.getByText("R2 Storage Usage")).toBeInTheDocument();
      expect(screen.getByText(/6\.2 GB \/ 10\.0 GB \(62\.0%\)/)).toBeInTheDocument();
    });

    expect(screen.getByRole("progressbar", { name: "R2 storage usage" })).toHaveAttribute(
      "aria-valuenow",
      "62",
    );
    expect(
      screen.getByText(/triggers at 9\.0 GB and deletes the oldest vehicle photos and invoice PDFs \(older than 7 days\) down to 4\.5 GB/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Vehicle photos")).toBeInTheDocument();
    expect(screen.getByText("1200")).toBeInTheDocument();
    expect(screen.getByText("Invoice PDFs")).toBeInTheDocument();
    expect(screen.getByText("420")).toBeInTheDocument();
    expect(screen.getByText("Business logos")).toBeInTheDocument();
    expect(screen.getByText("Expense receipts")).toBeInTheDocument();
  });

  it("shows an error state and retries when /settings/storage fails", async () => {
    let storageAttempts = 0;
    vi.mocked(api).mockImplementation((path: string) => {
      if (path === "/settings") {
        return Promise.resolve(settingsPayload(baseRows));
      }
      if (path === "/settings/storage") {
        storageAttempts += 1;
        if (storageAttempts === 1) {
          return Promise.reject(new Error("Storage summary unavailable."));
        }
        return Promise.resolve({
          accountTotalBytes: 1_000_000_000,
          breakdown: {
            businessLogos: { bytes: 0, count: 0 },
            expenseReceipts: { bytes: 0, count: 0 },
            invoicePdfs: { bytes: 400_000_000, count: 20 },
            other: { bytes: 0, count: 0 },
            vehiclePhotos: { bytes: 600_000_000, count: 50 },
          },
          freeTierBytes: 10_000_000_000,
          minProtectedAgeDays: 7,
          organizationTotalBytes: 1_000_000_000,
          targetBytes: 4_500_000_000,
          triggerBytes: 9_000_000_000,
          usagePercent: 10,
        });
      }
      return Promise.resolve({ success: true });
    });

    render(<SettingsPage />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /security/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /security/i }));

    await waitFor(() => {
      expect(screen.getByText("Storage summary unavailable.")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => {
      expect(screen.getByText(/1\.0 GB \/ 10\.0 GB \(10\.0%\)/)).toBeInTheDocument();
    });
    expect(storageAttempts).toBe(2);
  });
});
