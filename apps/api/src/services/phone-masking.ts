import { maskPhoneNumber } from "@washpro/domain";

export function maskedPhoneForRole(
  role: string,
  value: string | null,
): string | null {
  return role === "STAFF" && value !== null ? maskPhoneNumber(value) : value;
}

export function maskPhoneSnapshotRow<T>(row: T, role: string): T {
  if (role !== "STAFF" || row === null || typeof row !== "object") return row;
  const value = (row as { readonly customer_phone_snapshot?: unknown })
    .customer_phone_snapshot;
  if (typeof value !== "string") return row;
  return {
    ...row,
    customer_phone_snapshot: maskPhoneNumber(value),
  } as T;
}

export function maskInvoiceSnapshotRow<T>(row: T, role: string): T {
  const masked = maskPhoneSnapshotRow(row, role);
  if (role !== "STAFF" || masked === null || typeof masked !== "object")
    return masked;
  const json = (masked as { readonly invoice_snapshot_json?: unknown })
    .invoice_snapshot_json;
  if (typeof json !== "string") return masked;
  try {
    const snapshot = JSON.parse(json) as unknown;
    if (snapshot === null || typeof snapshot !== "object") return masked;
    const phone = (snapshot as { readonly customerPhone?: unknown })
      .customerPhone;
    if (typeof phone !== "string") return masked;
    return {
      ...masked,
      invoice_snapshot_json: JSON.stringify({
        ...snapshot,
        customerPhone: maskPhoneNumber(phone),
      }),
    } as T;
  } catch {
    return masked;
  }
}

export function maskCustomerPhoneRow<T>(row: T, role: string): T {
  if (role !== "STAFF" || row === null || typeof row !== "object") return row;
  const value = (row as { readonly customer_phone?: unknown }).customer_phone;
  if (typeof value !== "string") return row;
  return { ...row, customer_phone: maskPhoneNumber(value) } as T;
}
