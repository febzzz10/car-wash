import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WashJobRecord } from "../types";
import DashboardPage from "./dashboard";

const useAuthMock = vi.fn();
const useApiDataMock = vi.fn();

vi.mock("../auth", () => ({
  useAuth: () => useAuthMock(),
}));

vi.mock("../hooks/use-api-data", () => ({
  useApiData: (path: string, enabled?: boolean) => useApiDataMock(path, enabled),
}));

function makeJob(overrides: Partial<WashJobRecord>): WashJobRecord {
  return {
    balance_minor: 0,
    created_at: "2026-12-29T08:00:00.000Z",
    customer_name_snapshot: "Meera Shah",
    customer_phone_snapshot: "98xxxxxx01",
    id: "job-1",
    job_reference: "WJ-2026-000001",
    paid_amount_minor: 50000,
    payment_status: "PAID",
    primary_service_name_snapshot: "Full Wash",
    status: "COMPLETED",
    total_active_seconds: 600,
    total_amount_minor: 50000,
    vehicle_registration_snapshot: "KL 01 AA 1000",
    version: 1,
    ...overrides,
  };
}

describe("DashboardPage (staff view)", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useAuthMock.mockReturnValue({
      user: {
        branchId: "branch-1",
        fullName: "Ravi Kumar",
        id: "staff-1",
        permissions: ["wash_jobs.read"],
        role: "STAFF",
        username: "ravi",
      },
    });
  });

  it("displays average completed wash duration for staff", () => {
    useApiDataMock.mockImplementation((path: string) => {
      if (path === "/wash-jobs") {
        return {
          data: [
            makeJob({ id: "j1", status: "COMPLETED", total_active_seconds: 600 }),
            makeJob({
              id: "j2",
              status: "COMPLETED",
              total_active_seconds: 1200,
            }),
            makeJob({ id: "j3", status: "WAITING", total_active_seconds: 0 }),
          ],
          error: null,
          loading: false,
          reload: vi.fn(),
        };
      }
      return { data: null, error: null, loading: false, reload: vi.fn() };
    });

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    expect(screen.getByText("Average completed time")).toBeInTheDocument();
    expect(screen.getByText("00:15:00")).toBeInTheDocument();
  });

  it("displays em dash when no completed jobs have recorded duration", () => {
    useApiDataMock.mockImplementation((path: string) => {
      if (path === "/wash-jobs") {
        return {
          data: [
            makeJob({ id: "j1", status: "WAITING", total_active_seconds: 0 }),
          ],
          error: null,
          loading: false,
          reload: vi.fn(),
        };
      }
      return { data: null, error: null, loading: false, reload: vi.fn() };
    });

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    expect(screen.getByText("Average completed time")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});
