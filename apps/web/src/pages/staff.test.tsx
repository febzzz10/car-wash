import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import StaffPage from "./staff";

const usersFixture = [
  {
    employee_code: "EMP001",
    full_name: "Arun Kumar",
    id: "staff-1",
    last_login_at: "2026-12-26T08:00:00.000Z",
    last_login_location_at: "2026-12-26T08:00:10.000Z",
    last_login_location_place: "Kochi, Ernakulam",
    permissions_json: '["customers.read"]',
    role: "STAFF" as const,
    status: "ACTIVE",
    username: "arun",
    version: 1,
  },
];

const loginHistoryFixture = [
  {
    created_at: "2026-12-26T08:00:00.000Z",
    employee_code: "EMP001",
    expires_at: "2026-12-26T16:00:00.000Z",
    full_name: "Arun Kumar",
    last_seen_at: "2026-12-26T08:05:00.000Z",
    login_location_captured_at: "2026-12-26T08:00:10.000Z",
    login_location_place: "Kochi, Ernakulam",
    login_location_status: "CAPTURED",
    role: "STAFF" as const,
    session_id: "sess-1",
    status: "ACTIVE",
    user_id: "staff-1",
    username: "arun",
  },
];

const activityFixture = {
  audits: [
    {
      action: "STAFF_LOGIN_LOCATION_CAPTURED",
      created_at: "2026-12-26T08:00:10.000Z",
      severity: "INFO",
    },
  ],
  loginAttempts: [],
  sessions: [
    {
      created_at: "2026-12-26T08:00:00.000Z",
      id: "sess-1",
      login_location_captured_at: "2026-12-26T08:00:10.000Z",
      login_location_place: "Kochi, Ernakulam",
      login_location_status: "CAPTURED",
      status: "ACTIVE",
    },
  ],
};

vi.mock("../components/toast", () => ({
  useToast: () => ({ error: vi.fn(), success: vi.fn() }),
}));

vi.mock("../hooks/use-api-data", () => ({
  useApiData: (url: string, enabled = true) => {
    if (!enabled) {
      return { data: null, error: null, loading: false, reload: vi.fn() };
    }
    if (url === "/users") {
      return { data: usersFixture, error: null, loading: false, reload: vi.fn() };
    }
    if (url.startsWith("/users/login-history")) {
      return {
        data: loginHistoryFixture,
        error: null,
        loading: false,
        reload: vi.fn(),
      };
    }
    if (url === "/users/staff-1/activity") {
      return {
        data: activityFixture,
        error: null,
        loading: false,
        reload: vi.fn(),
      };
    }
    return { data: null, error: null, loading: false, reload: vi.fn() };
  },
}));

afterEach(() => {
  cleanup();
});

describe("StaffPage login location visibility", () => {
  it("shows login location in the staff table and recent staff logins card", () => {
    render(
      <MemoryRouter>
        <StaffPage />
      </MemoryRouter>,
    );

    expect(screen.getAllByText("Login location").length).toBeGreaterThanOrEqual(
      2,
    );
    expect(screen.getByText("Recent staff logins")).toBeInTheDocument();
    expect(screen.getAllByText("Kochi, Ernakulam")).toHaveLength(2);
    expect(screen.getAllByText("Arun Kumar").length).toBeGreaterThanOrEqual(2);
  });

  it("shows login history with location inside the staff activity dialog", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <StaffPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: "View activity" }));

    expect(await screen.findByText("Arun Kumar activity")).toBeInTheDocument();
    expect(screen.getByText("Login history")).toBeInTheDocument();
    expect(screen.getByText("Audit activity")).toBeInTheDocument();
    expect(screen.getAllByText("Kochi, Ernakulam").length).toBeGreaterThanOrEqual(
      3,
    );
  });
});
