import { describe, expect, it } from "vitest";

import {
  VEHICLE_CATALOG,
  VEHICLE_COLOURS,
  filterAndMergeSuggestions,
  getMakesForVehicleType,
  getModelsForMake,
  isRemoteMakeCompatible,
  isRemoteModelCompatible,
  normalizeLookupKey,
} from "./indian-vehicles";

describe("indian-vehicles dataset & helpers", () => {
  it("contains extensive makes for all three vehicle types", () => {
    const twoWheelers = getMakesForVehicleType("TWO_WHEELER");
    const threeWheelers = getMakesForVehicleType("THREE_WHEELER");
    const fourWheelers = getMakesForVehicleType("FOUR_WHEELER");

    expect(twoWheelers).toContain("Hero");
    expect(twoWheelers).toContain("Honda");
    expect(twoWheelers).toContain("Royal Enfield");
    expect(twoWheelers).toContain("Ola Electric");
    expect(twoWheelers).toContain("Ather");

    expect(threeWheelers).toContain("Bajaj");
    expect(threeWheelers).toContain("Piaggio");
    expect(threeWheelers).toContain("Mahindra");
    expect(threeWheelers).toContain("Euler");

    expect(fourWheelers).toContain("Maruti Suzuki");
    expect(fourWheelers).toContain("Hyundai");
    expect(fourWheelers).toContain("Tata");
    expect(fourWheelers).toContain("Mahindra");
    expect(fourWheelers).toContain("Toyota");
    expect(fourWheelers).toContain("Mercedes-Benz");
    expect(fourWheelers).toContain("BYD");

    expect(Object.keys(VEHICLE_CATALOG.TWO_WHEELER).length).toBeGreaterThanOrEqual(25);
    expect(Object.keys(VEHICLE_CATALOG.THREE_WHEELER).length).toBeGreaterThanOrEqual(8);
    expect(Object.keys(VEHICLE_CATALOG.FOUR_WHEELER).length).toBeGreaterThanOrEqual(30);
  });

  it("includes comprehensive colours with swatches", () => {
    const names = VEHICLE_COLOURS.map((c) => c.name);
    expect(names).toContain("White");
    expect(names).toContain("Pearl White");
    expect(names).toContain("Black");
    expect(names).toContain("Matte Black");
    expect(names).toContain("Silver");
    expect(names).toContain("Blue");
    expect(names).toContain("Bronze");
    expect(names).toContain("Dual-Tone");
    for (const colour of VEHICLE_COLOURS) {
      expect(colour.swatch).toBeTruthy();
    }
  });

  it("normalizes lookup keys by trimming, collapsing spaces, and lowercasing", () => {
    expect(normalizeLookupKey("  Maruti   Suzuki  ")).toBe("maruti suzuki");
  });

  it("filters models by make and vehicle type", () => {
    const hyundaiModels = getModelsForMake("FOUR_WHEELER", "hyundai");
    expect(hyundaiModels).toContain("Creta");
    expect(hyundaiModels).toContain("i20");
    expect(hyundaiModels).not.toContain("Activa 6G");

    const hondaTwoWheeler = getModelsForMake("TWO_WHEELER", "Honda");
    expect(hondaTwoWheeler).toContain("Activa 6G");
    expect(hondaTwoWheeler).not.toContain("City");

    const hondaFourWheeler = getModelsForMake("FOUR_WHEELER", "Honda");
    expect(hondaFourWheeler).toContain("City");
    expect(hondaFourWheeler).not.toContain("Activa 6G");

    expect(getModelsForMake("FOUR_WHEELER", "CustomBrand")).toEqual([]);
  });

  it("filters cross-type catalog makes and cross-make catalog models while keeping custom DB values", () => {
    expect(isRemoteMakeCompatible("Maruti Suzuki", "TWO_WHEELER")).toBe(false);
    expect(isRemoteMakeCompatible("Royal Enfield", "TWO_WHEELER")).toBe(true);
    expect(isRemoteMakeCompatible("MyCustomShopBike", "TWO_WHEELER")).toBe(true);

    expect(isRemoteModelCompatible("Creta", "FOUR_WHEELER", "Hyundai")).toBe(true);
    expect(isRemoteModelCompatible("City", "FOUR_WHEELER", "Hyundai")).toBe(false);
    expect(isRemoteModelCompatible("SpecialEditionZ", "FOUR_WHEELER", "Hyundai")).toBe(true);
  });

  it("performs case-insensitive 1-char matching with startsWith ranked before includes", () => {
    const items = [
      { name: "Dark Blue" },
      { name: "Black", swatch: "#111827" },
      { name: "Blue", swatch: "#2563EB" },
      { name: "Bronze", swatch: "#8C6239" },
      { name: "Midnight Blue" },
    ];
    const resultsB = filterAndMergeSuggestions("b", items);
    const resultsUpperB = filterAndMergeSuggestions("B", items);
    expect(resultsB).toEqual(resultsUpperB);
    expect(resultsB.map((r) => r.name)).toEqual([
      "Black",
      "Blue",
      "Bronze",
      "Dark Blue",
      "Midnight Blue",
    ]);

    const resultsBl = filterAndMergeSuggestions("BL", items);
    expect(resultsBl.map((r) => r.name)).toEqual([
      "Black",
      "Blue",
      "Dark Blue",
      "Midnight Blue",
    ]);
  });

  it("deduplicates merged local and remote suggestions case-insensitively, preferring local casing and swatch", () => {
    const local = [{ name: "Pearl White", swatch: "#F8F7F4" }];
    const remote = [
      { name: "pearl white" },
      { name: "Midnight Pearl" },
      { name: "Pearl Green" },
    ];
    const merged = filterAndMergeSuggestions("pearl", local, remote);
    expect(merged).toEqual([
      { name: "Pearl Green" },
      { name: "Pearl White", swatch: "#F8F7F4" },
      { name: "Midnight Pearl" },
    ]);
  });
});
