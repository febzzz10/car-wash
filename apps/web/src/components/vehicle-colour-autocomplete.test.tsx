import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import VehicleColourAutocomplete from "./vehicle-colour-autocomplete";

vi.mock("../lib/api", () => ({
  api: vi.fn(),
  queryString: vi.fn().mockImplementation(
    (params: Record<string, string | undefined>) => {
      const filtered: Record<string, string> = {};
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== "") filtered[k] = v;
      }
      return `?${new URLSearchParams(filtered).toString()}`;
    },
  ),
}));

const { api } = vi.mocked(await import("../lib/api"));

describe("VehicleColourAutocomplete", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows colour suggestions with swatches on focus", () => {
    render(<VehicleColourAutocomplete name="colour" />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getByRole("option", { name: "White" })).toBeTruthy();
    expect(document.querySelector(".autocomplete-swatch")).toBeTruthy();
  });

  it("filters instantly and case-insensitively from the first character", () => {
    render(<VehicleColourAutocomplete name="colour" />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "bl" } });
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options[0]).toBe("Black");
    expect(options).toContain("Blue");
    expect(options.indexOf("Black")).toBeLessThan(options.indexOf("Dark Blue"));
  });

  it("merges custom DB colours and deduplicates case-insensitively", async () => {
    vi.mocked(api).mockResolvedValue([
      { name: "black" },
      { name: "Blazing Sapphire" },
    ]);
    render(<VehicleColourAutocomplete name="colour" />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "bl" } });
    await waitFor(() => {
      expect(api).toHaveBeenCalledWith(
        expect.stringContaining("/vehicle-colours"),
        expect.anything(),
      );
      expect(screen.getByRole("option", { name: "Blazing Sapphire" })).toBeTruthy();
    });
    const blackOptions = screen
      .getAllByRole("option")
      .filter((o) => o.textContent?.toLowerCase() === "black");
    expect(blackOptions).toHaveLength(1);
    expect(blackOptions[0]).toHaveTextContent("Black");
  });

  it("supports keyboard navigation, Enter selection, Escape close, and click outside", () => {
    const onChange = vi.fn();
    render(<VehicleColourAutocomplete name="colour" onChange={onChange} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "B" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("Beige");
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.focus(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps input editable and local suggestions working when API fails", async () => {
    vi.mocked(api).mockRejectedValue(new Error("Network error"));
    const onChange = vi.fn();
    render(<VehicleColourAutocomplete name="colour" onChange={onChange} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "M" } });
    await waitFor(() => {
      expect(api).toHaveBeenCalled();
    });
    expect(screen.getByRole("option", { name: "Maroon" })).toBeTruthy();
    fireEvent.change(input, { target: { value: "Custom Sunset Copper" } });
    expect(onChange).toHaveBeenLastCalledWith("Custom Sunset Copper");
  });
});
