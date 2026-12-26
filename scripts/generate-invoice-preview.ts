import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { buildInvoicePdf } from "../apps/api/src/services/invoice-pdf.ts";

const outputDirectory = resolve("output/pdf");
await mkdir(outputDirectory, { recursive: true });

// 1. Clean single-item paid invoice (mirrors WP-2026-000022 shape)
const simplePdf = await buildInvoicePdf({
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
  paymentMethods: ["UPI"],
  paymentStatus: "PAID",
  referralCode: "WP55A6ED66",
  staffName: "Arun",
  subtotalMinor: 80000,
  taxMinor: 0,
  taxRegistration: null,
  terms: "Payment records are retained as append-only transactions.",
  thankYouMessage: "Thank you for choosing us.",
  timezone: "Asia/Kolkata",
  totalMinor: 80000,
  vehicle: "KL 04 2000 - Two Wheeler - KTM - 390",
  washCompletedAt: "2026-12-26T11:38:30.000Z",
  washDurationSeconds: 5,
  washStartedAt: "2026-12-26T11:38:24.000Z",
});

// 2. Full multi-item GST invoice with itemized discounts and tip
const fullPdf = await buildInvoicePdf({
  balanceMinor: 34300,
  businessAddress: "1 Water Road, Kochi, Kerala 682001",
  businessContact: "+91 98765 43210 | hello@washpro.in",
  businessName: "WashPro Car Care",
  couponDiscountMinor: 5000,
  currencyCode: "INR",
  customerName: "Meera Shah",
  customerPhone: "+91 98765 00001",
  discountMinor: 15000,
  footer: "Clean cars, clear records.",
  invoiceNumber: "WP-2026-000001",
  issuedAt: "2026-07-23T10:35:00.000Z",
  items: [
    {
      name: "Premium exterior and interior foam wash with underbody rinse",
      quantity: 1,
      totalMinor: 120000,
      unitPriceMinor: 120000,
    },
    {
      name: "Wax polish finish",
      quantity: 1,
      totalMinor: 80000,
      unitPriceMinor: 80000,
    },
  ],
  manualDiscountMinor: 2500,
  paidMinor: 185900,
  paymentMethods: ["UPI", "Cash"],
  paymentStatus: "PARTIALLY_PAID",
  referralCode: "MEERA123",
  referralDiscountMinor: 2500,
  rewardDiscountMinor: 2000,
  staffName: "Ravi Kumar",
  subtotalMinor: 200000,
  taxMinor: 33300,
  taxRegistration: "32ABCDE1234F1Z5",
  terms: "This is a computer-generated invoice and does not require a signature.",
  thankYouMessage: "Thank you for choosing WashPro Car Care. Visit again soon!",
  timezone: "Asia/Kolkata",
  tipMinor: 10000,
  totalMinor: 220200,
  vehicle: "KL 01 AA 1000 - Four Wheeler - Tata Nexon",
  washCardDiscountMinor: 3000,
  washCompletedAt: "2026-07-23T10:30:00.000Z",
  washDurationSeconds: 1800,
  washStartedAt: "2026-07-23T10:00:00.000Z",
});

await writeFile(
  resolve(outputDirectory, "washpro-invoice-preview.pdf"),
  simplePdf,
);
await writeFile(
  resolve(outputDirectory, "washpro-invoice-full-preview.pdf"),
  fullPdf,
);
console.log("Generated invoice previews in output/pdf/");
