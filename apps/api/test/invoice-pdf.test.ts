import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";

import {
  buildInvoicePdf,
  type InvoicePdfSnapshot,
} from "../src/services/invoice-pdf";

async function inflateDeflate(input: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream("deflate");
  const writer = stream.writable.getWriter();
  await writer.write(input.slice());
  await writer.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

function findBytes(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let i = from; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const enc = new TextEncoder();
  const dec = new TextDecoder("ascii");
  const startMarker = enc.encode("stream");
  const endMarker = enc.encode("endstream");
  const chunks: string[] = [];

  let cursor = 0;
  while (cursor < bytes.length) {
    const markerIdx = findBytes(bytes, startMarker, cursor);
    if (markerIdx === -1) break;
    let bodyStart = markerIdx + startMarker.length;
    if (bytes[bodyStart] === 0x0d && bytes[bodyStart + 1] === 0x0a) {
      bodyStart += 2;
    } else if (bytes[bodyStart] === 0x0a) {
      bodyStart += 1;
    } else {
      cursor = bodyStart;
      continue;
    }
    const endIdx = findBytes(bytes, endMarker, bodyStart);
    if (endIdx === -1) break;
    let bodyEnd = endIdx;
    if (bytes[bodyEnd - 2] === 0x0d && bytes[bodyEnd - 1] === 0x0a) {
      bodyEnd -= 2;
    } else if (bytes[bodyEnd - 1] === 0x0a) {
      bodyEnd -= 1;
    }
    try {
      const inflated = await inflateDeflate(bytes.subarray(bodyStart, bodyEnd));
      chunks.push(dec.decode(inflated));
    } catch {
      // Skip non-deflate streams
    }
    cursor = endIdx + endMarker.length;
  }

  const combined = chunks.join("\n");
  const hexDecoded = combined.replace(/<([0-9A-Fa-f]{2,})>/gu, (_, hex: string) => {
    let out = "";
    for (let i = 0; i < hex.length; i += 2) {
      out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    }
    return out;
  });
  return `${combined}\n${hexDecoded}`;
}

function baseSnapshot(
  overrides?: Partial<InvoicePdfSnapshot>,
): InvoicePdfSnapshot {
  return {
    balanceMinor: 0,
    businessAddress: "",
    businessContact: "",
    businessName: "WashPro",
    currencyCode: "INR",
    customerName: "Abin",
    customerPhone: "9400312987",
    discountMinor: 0,
    footer: "Generated securely by WashPro.",
    invoiceNumber: "WP-2026-000022",
    issuedAt: "2026-12-26T11:39:38.000Z",
    items: [
      {
        name: "Full wash",
        quantity: 1,
        totalMinor: 80000,
        unitPriceMinor: 80000,
      },
    ],
    paidMinor: 80000,
    paymentStatus: "PAID",
    referralCode: "WP55A6ED66",
    staffName: "Arun",
    subtotalMinor: 80000,
    taxMinor: 0,
    taxRegistration: null,
    thankYouMessage: "Thank you for choosing us.",
    terms: "Payment records are retained as append-only transactions.",
    totalMinor: 80000,
    vehicle: "KL 04 2000 - Two Wheeler - KTM - 390",
    washCompletedAt: "2026-12-26T11:38:30.000Z",
    washDurationSeconds: 5,
    washStartedAt: "2026-12-26T11:38:24.000Z",
    ...overrides,
  };
}

describe("buildInvoicePdf", () => {
  it("renders a single-page PDF for a simple paid invoice without tax", async () => {
    const bytes = await buildInvoicePdf(
      baseSnapshot({ paymentMethods: ["UPI"], timezone: "Asia/Kolkata" }),
    );
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("%PDF");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const text = await extractPdfText(bytes);
    expect(text).toContain("INVOICE");
    expect(text).not.toContain("TAX INVOICE");
    expect(text).not.toContain("Powered by WashPro");
    expect(text).not.toContain("append-only");
    expect(text).toContain("Computer-generated invoice. No signature required.");
    expect(text).toContain("Duration: 5 sec");
    expect(text).toContain("Payment: UPI");
    expect(text).toContain("Page 1 of 1");
  });

  it("renders a full tax invoice with itemized discounts, GSTIN, tip, and payment methods", async () => {
    const bytes = await buildInvoicePdf(
      baseSnapshot({
        balanceMinor: 34300,
        businessAddress: "1 Water Road, Kochi, Kerala 682001",
        businessContact: "+91 98765 43210 | hello@washpro.in",
        businessName: "WashPro Car Care",
        couponDiscountMinor: 5000,
        discountMinor: 15000,
        footer: "Clean cars, clear records.",
        items: [
          {
            name: "Premium exterior and interior foam wash with underbody rinse",
            quantity: 1,
            totalMinor: 120000,
            unitPriceMinor: 120000,
          },
          {
            name: "Wax polish",
            quantity: 1,
            totalMinor: 80000,
            unitPriceMinor: 80000,
          },
        ],
        manualDiscountMinor: 2500,
        paidMinor: 185900,
        paymentMethods: ["UPI", "Cash"],
        paymentStatus: "PARTIALLY_PAID",
        referralDiscountMinor: 2500,
        rewardDiscountMinor: 2000,
        roundingMinor: 100,
        subtotalMinor: 200000,
        taxMinor: 33300,
        taxRegistration: "32ABCDE1234F1Z5",
        terms: "Computer-generated invoice. No signature required.",
        timezone: "Asia/Kolkata",
        tipMinor: 10000,
        totalMinor: 220200,
        washCardDiscountMinor: 3000,
      }),
    );
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("%PDF");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const text = await extractPdfText(bytes);
    expect(text).toContain("TAX INVOICE");
    expect(text).toContain("PARTIALLY PAID");
    expect(text).toContain("Wash Card");
    expect(text).toContain("Coupon");
    expect(text).toContain("Tip Received");
    expect(text).toContain("Total Received");
    expect(text).toContain("GSTIN / Tax ID: 32ABCDE1234F1Z5");
    expect(text).toContain("Powered by WashPro");
  });

  it("paginates long multi-item invoices cleanly across multiple pages", async () => {
    const items = Array.from({ length: 24 }, (_, idx) => ({
      name: `Detailing service line item #${idx + 1} with extended description`,
      quantity: 1,
      totalMinor: 50000,
      unitPriceMinor: 50000,
    }));
    const bytes = await buildInvoicePdf(
      baseSnapshot({
        items,
        paidMinor: 1200000,
        subtotalMinor: 1200000,
        totalMinor: 1200000,
      }),
    );
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("%PDF");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
    const text = await extractPdfText(bytes);
    expect(text).toContain(`Page 1 of ${doc.getPageCount()}`);
    expect(text).toContain(
      `Page ${doc.getPageCount()} of ${doc.getPageCount()}`,
    );
  });
});
