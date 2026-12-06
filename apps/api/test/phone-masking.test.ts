import { describe, expect, it } from "vitest";

import { maskInvoiceSnapshotRow } from "../src/services/phone-masking";

const row = {
  customer_phone_snapshot: "+919002005005",
  invoice_snapshot_json: '{"customerPhone":"+919002005005","items":[]}',
};

describe("maskInvoiceSnapshotRow", () => {
  it("masks both the column and the nested snapshot phone for staff", () => {
    const masked = maskInvoiceSnapshotRow(row, "STAFF");
    expect(masked.customer_phone_snapshot).toBe("+91 90xxxxxx05");
    expect(JSON.parse(String(masked.invoice_snapshot_json))).toEqual({
      customerPhone: "+91 90xxxxxx05",
      items: [],
    });
  });

  it("leaves admin rows untouched", () => {
    expect(maskInvoiceSnapshotRow(row, "ADMIN")).toBe(row);
  });

  it("tolerates malformed, non-object, and phone-free snapshots", () => {
    for (const json of ["not json", "[]", "null", "{}", undefined]) {
      const input = { ...row, invoice_snapshot_json: json };
      const masked = maskInvoiceSnapshotRow(input, "STAFF");
      expect(masked.customer_phone_snapshot).toBe("+91 90xxxxxx05");
      expect(masked.invoice_snapshot_json).toBe(json);
    }
  });
});
