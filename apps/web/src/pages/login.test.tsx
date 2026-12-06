import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import LoginPage from "./login";

const login = vi.fn<(identifier: string, password: string) => Promise<void>>();

vi.mock("../auth", () => ({
  useAuth: () => ({ login, user: null }),
}));

afterEach(() => {
  cleanup();
  login.mockReset();
});

function renderLogin() {
  return render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  );
}

describe("LoginPage identifier field", () => {
  it("accepts a username, email, or phone without browser email validation", async () => {
    login.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderLogin();
    const identifier = screen.getByLabelText("Email or username");
    expect(identifier).toHaveAttribute("type", "text");
    expect(identifier).toHaveAttribute("autocomplete", "username");
    for (const value of ["staff-one", "staff@washpro.test", "9876543210"]) {
      await user.clear(identifier);
      await user.type(identifier, value);
      await user.type(screen.getByLabelText("Password"), "Correct!234");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() =>
        expect(login).toHaveBeenCalledWith(value, "Correct!234"),
      );
      login.mockClear();
      await user.clear(screen.getByLabelText("Password"));
    }
  });

  it("shows the credential error and keeps the identifier for retry", async () => {
    login.mockRejectedValue(
      new Error("The username or password is incorrect."),
    );
    const user = userEvent.setup();
    renderLogin();
    const identifier = screen.getByLabelText("Email or username");
    await user.type(identifier, "9876543210");
    await user.type(screen.getByLabelText("Password"), "Wrong!234");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("incorrect");
    expect(identifier).toHaveValue("9876543210");
  });
});
