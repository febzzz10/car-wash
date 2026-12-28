import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";

import { ApiError } from "../http/errors";

export interface InvoicePdfItem {
  readonly name: string;
  readonly quantity: number;
  readonly totalMinor: number;
  readonly unitPriceMinor: number;
}

export interface InvoicePdfSnapshot {
  readonly balanceMinor: number;
  readonly businessAddress: string;
  readonly businessContact: string;
  readonly businessName: string;
  readonly couponDiscountMinor?: number;
  readonly currencyCode: string;
  readonly customerName: string;
  readonly customerPhone: string;
  readonly discountMinor: number;
  readonly footer: string;
  readonly invoiceNumber: string;
  readonly issuedAt: string;
  readonly items: readonly InvoicePdfItem[];
  readonly manualDiscountMinor?: number;
  readonly paidMinor: number;
  readonly paymentMethods?: readonly string[];
  readonly paymentStatus: string;
  readonly referralCode: string | null;
  readonly referralDiscountMinor?: number;
  readonly rewardDiscountMinor?: number;
  readonly roundingMinor?: number;
  readonly staffName: string;
  readonly subtotalMinor: number;
  readonly taxMinor: number;
  readonly taxRegistration: string | null;
  readonly thankYouMessage: string;
  readonly terms: string;
  readonly timezone?: string;
  readonly tipMinor?: number;
  readonly totalMinor: number;
  readonly vehicle: string;
  readonly washCardDiscountMinor?: number;
  readonly washCompletedAt: string | null;
  readonly washDurationSeconds: number | null;
  readonly washStartedAt: string | null;
}

export interface InvoiceLogo {
  readonly bytes: Uint8Array;
  readonly mimeType: "image/jpeg" | "image/png";
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 44;
const RIGHT_X = PAGE_W - MARGIN_X;
const CONTENT_W = RIGHT_X - MARGIN_X;
const DEFAULT_TIMEZONE = "Asia/Kolkata";
const LEGACY_TERMS = "Payment records are retained as append-only transactions.";

const navy = rgb(15 / 255, 36 / 255, 57 / 255); // #0F2439
const sky = rgb(14 / 255, 165 / 255, 233 / 255); // #0EA5E9
const skyDark = rgb(2 / 255, 132 / 255, 199 / 255); // #0284C7
const ink = rgb(15 / 255, 23 / 255, 42 / 255); // #0F172A
const body = rgb(71 / 255, 85 / 255, 105 / 255); // #475569
const muted = rgb(100 / 255, 116 / 255, 139 / 255); // #64748B
const border = rgb(226 / 255, 232 / 255, 240 / 255); // #E2E8F0
const surface = rgb(248 / 255, 250 / 255, 252 / 255); // #F8FAFC
const white = rgb(1, 1, 1);

const emeraldBg = rgb(236 / 255, 253 / 255, 245 / 255);
const emeraldBorder = rgb(167 / 255, 243 / 255, 208 / 255);
const emeraldText = rgb(6 / 255, 95 / 255, 70 / 255);

const amberBg = rgb(255 / 255, 251 / 255, 235 / 255);
const amberBorder = rgb(253 / 255, 230 / 255, 138 / 255);
const amberText = rgb(146 / 255, 64 / 255, 14 / 255);

const roseBg = rgb(255 / 255, 241 / 255, 242 / 255);
const roseBorder = rgb(254 / 255, 205 / 255, 211 / 255);
const roseText = rgb(185 / 255, 28 / 255, 28 / 255);

function safeText(value: string): string {
  return value
    .replace(/[\u00A0\u202F\u2009]/gu, " ")
    .replace(/[\u2013\u2014]/gu, "-")
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[\u201C\u201D]/gu, '"')
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/gu, "?");
}

function formatMoney(minor: number, currency: string): string {
  const code = safeText(currency.trim().toUpperCase() || "INR");
  const isNegative = minor < 0;
  const amount = Math.abs(minor) / 100;
  const locale = code === "INR" ? "en-IN" : "en-US";
  const formatted = amount.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return isNegative ? `-${code} ${formatted}` : `${code} ${formatted}`;
}

function resolveTimeZone(candidate: string | undefined): string {
  const value = (candidate ?? "").trim() || DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value }).format(new Date());
    return value;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function formatLocalDateTime(
  value: string | null,
  timeZone: string,
): string {
  if (value === null) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      hour: "2-digit",
      hour12: true,
      minute: "2-digit",
      month: "short",
      timeZone,
      year: "numeric",
    }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes): string =>
      parts.find((part) => part.type === type)?.value ?? "";
    const period = get("dayPeriod").toUpperCase();
    return `${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} ${period}`.trim();
  } catch {
    return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
  }
}

function formatTimeOnly(value: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: true,
    minute: "2-digit",
    timeZone,
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`.trim();
}

function formatDateKey(value: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).format(date);
}

function formatServiceWindow(
  startIso: string | null,
  endIso: string | null,
  timeZone: string,
): string {
  if (startIso === null && endIso === null) return "-";
  if (startIso !== null && endIso === null) {
    return formatLocalDateTime(startIso, timeZone);
  }
  if (startIso === null && endIso !== null) {
    return formatLocalDateTime(endIso, timeZone);
  }
  const start = startIso as string;
  const end = endIso as string;
  const startKey = formatDateKey(start, timeZone);
  const endKey = formatDateKey(end, timeZone);
  if (startKey !== "" && startKey === endKey) {
    return `${formatLocalDateTime(start, timeZone)} - ${formatTimeOnly(end, timeZone)}`;
  }
  return `${formatLocalDateTime(start, timeZone)} to ${formatLocalDateTime(end, timeZone)}`;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
    return "-";
  }
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours} hr ${minutes} min` : `${hours} hr`;
  }
  if (minutes > 0) {
    return secs > 0 ? `${minutes} min ${secs} sec` : `${minutes} min`;
  }
  return `${secs} sec`;
}

function formatStatusLabel(status: string): string {
  return safeText(status.trim().toUpperCase().replaceAll("_", " ") || "PENDING");
}

function statusPalette(status: string): {
  readonly bg: ReturnType<typeof rgb>;
  readonly border: ReturnType<typeof rgb>;
  readonly text: ReturnType<typeof rgb>;
} {
  const normalized = status.trim().toUpperCase();
  if (normalized === "PAID") {
    return { bg: emeraldBg, border: emeraldBorder, text: emeraldText };
  }
  if (normalized === "PARTIALLY_PAID") {
    return { bg: amberBg, border: amberBorder, text: amberText };
  }
  if (normalized === "REFUNDED" || normalized === "CANCELLED") {
    return { bg: roseBg, border: roseBorder, text: roseText };
  }
  return { bg: surface, border, text: body };
}

function drawText(
  page: PDFPage,
  font: PDFFont,
  text: string,
  x: number,
  y: number,
  size = 9,
  color = ink,
): void {
  page.drawText(safeText(text), { color, font, size, x, y });
}

function drawRightText(
  page: PDFPage,
  font: PDFFont,
  text: string,
  rightX: number,
  y: number,
  size = 9,
  color = ink,
): void {
  const safe = safeText(text);
  const width = font.widthOfTextAtSize(safe, size);
  page.drawText(safe, { color, font, size, x: rightX - width, y });
}

function wrapText(
  font: PDFFont,
  text: string,
  size: number,
  maxWidth: number,
): string[] {
  const clean = safeText(text).trim();
  if (clean.length === 0) return [];
  const paragraphs = clean.split(/\r?\n/u);
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/u).filter(Boolean);
    if (words.length === 0) continue;
    let current = "";
    for (const word of words) {
      const candidate = current.length === 0 ? word : `${current} ${word}`;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
      } else {
        if (current.length > 0) lines.push(current);
        current = word;
        // Hard-break single tokens wider than maxWidth
        while (
          current.length > 1 &&
          font.widthOfTextAtSize(current, size) > maxWidth
        ) {
          let splitAt = current.length - 1;
          while (
            splitAt > 1 &&
            font.widthOfTextAtSize(current.slice(0, splitAt), size) > maxWidth
          ) {
            splitAt -= 1;
          }
          lines.push(current.slice(0, splitAt));
          current = current.slice(splitAt);
        }
      }
    }
    if (current.length > 0) lines.push(current);
  }
  return lines;
}

export async function buildInvoicePdf(
  snapshot: InvoicePdfSnapshot,
  logo?: InvoiceLogo,
): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const timeZone = resolveTimeZone(snapshot.timezone);

  let embeddedLogo: PDFImage | undefined;
  if (logo !== undefined) {
    try {
      embeddedLogo =
        logo.mimeType === "image/png"
          ? await document.embedPng(logo.bytes)
          : await document.embedJpg(logo.bytes);
    } catch {
      embeddedLogo = undefined;
    }
  }

  const isTaxInvoice =
    snapshot.taxMinor > 0 ||
    (snapshot.taxRegistration !== null &&
      snapshot.taxRegistration.trim().length > 0);
  const documentTitle = isTaxInvoice ? "TAX INVOICE" : "INVOICE";
  const statusLabel = formatStatusLabel(snapshot.paymentStatus);
  const palette = statusPalette(snapshot.paymentStatus);
  const issuedDisplay = formatLocalDateTime(snapshot.issuedAt, timeZone);

  const pages: PDFPage[] = [];

  const drawHeader = (target: PDFPage): number => {
    // Full-width top accent bar (75% navy, 25% sky blue)
    const navyWidth = PAGE_W * 0.75;
    target.drawRectangle({
      color: navy,
      height: 5,
      width: navyWidth,
      x: 0,
      y: PAGE_H - 5,
    });
    target.drawRectangle({
      color: sky,
      height: 5,
      width: PAGE_W - navyWidth,
      x: navyWidth,
      y: PAGE_H - 5,
    });

    // Clean white letterhead band
    const bandCenterY = 777;
    let textX = MARGIN_X;
    if (embeddedLogo !== undefined) {
      const dims = embeddedLogo.scaleToFit(54, 54);
      target.drawImage(embeddedLogo, {
        height: dims.height,
        width: dims.width,
        x: MARGIN_X,
        y: bandCenterY - dims.height / 2,
      });
      textX = MARGIN_X + 68;
    }

    const leftMaxW = Math.max(120, 382 - textX);
    const subLines: string[] = [];
    if (snapshot.businessAddress.trim().length > 0) {
      subLines.push(
        ...wrapText(regular, snapshot.businessAddress, 8, leftMaxW).slice(0, 2),
      );
    }
    if (snapshot.businessContact.trim().length > 0) {
      subLines.push(
        ...wrapText(regular, snapshot.businessContact, 8, leftMaxW).slice(0, 1),
      );
    }
    if (
      snapshot.taxRegistration !== null &&
      snapshot.taxRegistration.trim().length > 0
    ) {
      subLines.push(`GSTIN / Tax ID: ${snapshot.taxRegistration.trim()}`);
    }

    if (subLines.length === 0) {
      drawText(
        target,
        bold,
        snapshot.businessName,
        textX,
        bandCenterY - 6,
        18,
        navy,
      );
    } else {
      const nameY = 795;
      drawText(target, bold, snapshot.businessName, textX, nameY, 17, navy);
      let lineY = nameY - 16;
      for (const line of subLines) {
        drawText(target, regular, line, textX, lineY, 8, muted);
        lineY -= 11.5;
      }
    }

    // Right column: title, number, date, status pill
    drawRightText(target, bold, documentTitle, RIGHT_X, 797, 15, navy);
    drawRightText(
      target,
      bold,
      snapshot.invoiceNumber,
      RIGHT_X,
      780,
      10.5,
      skyDark,
    );
    drawRightText(target, regular, issuedDisplay, RIGHT_X, 766, 8.5, muted);

    const pillFontSize = 7.5;
    const pillTextW = bold.widthOfTextAtSize(statusLabel, pillFontSize);
    const pillW = pillTextW + 20;
    const pillH = 17;
    const pillX = RIGHT_X - pillW;
    const pillY = 740;
    target.drawRectangle({
      borderColor: palette.border,
      borderWidth: 0.75,
      color: palette.bg,
      height: pillH,
      width: pillW,
      x: pillX,
      y: pillY,
    });
    drawText(
      target,
      bold,
      statusLabel,
      pillX + 10,
      pillY + 5.5,
      pillFontSize,
      palette.text,
    );

    // Subtle bottom divider
    target.drawLine({
      color: border,
      end: { x: RIGHT_X, y: 726 },
      start: { x: MARGIN_X, y: 726 },
      thickness: 1,
    });

    return 706;
  };

  const addPage = (): { page: PDFPage; y: number } => {
    const nextPage = document.addPage([PAGE_W, PAGE_H]);
    pages.push(nextPage);
    const startY = drawHeader(nextPage);
    return { page: nextPage, y: startY };
  };

  let { page, y } = addPage();

  // Two-column Bill-To & Vehicle Details Card
  const methodsDisplay = (snapshot.paymentMethods ?? [])
    .map((method) => safeText(method.trim()))
    .filter(Boolean)
    .join(", ");

  const leftColX = MARGIN_X + 14;
  const rightColX = 314;
  const colMaxW = 224;

  const customerLines = wrapText(regular, snapshot.customerName, 11, colMaxW);
  const vehicleLines = wrapText(bold, snapshot.vehicle, 9.5, colMaxW);

  const leftHeight =
    14 +
    customerLines.length * 14 +
    14 + // phone
    (methodsDisplay.length > 0 ? 13 : 0);
  const rightHeight =
    14 + vehicleLines.length * 13 + 14; // staff
  const topSectionH = Math.max(leftHeight, rightHeight, 56) + 12;
  const bottomStripH = 26;
  const cardH = topSectionH + bottomStripH;
  const cardBottomY = y - cardH;
  const stripTopY = cardBottomY + bottomStripH;

  page.drawRectangle({
    borderColor: border,
    borderWidth: 0.75,
    color: surface,
    height: cardH,
    width: CONTENT_W,
    x: MARGIN_X,
    y: cardBottomY,
  });

  // Vertical column divider
  page.drawLine({
    color: border,
    end: { x: 298, y: y - 10 },
    start: { x: 298, y: stripTopY + 8 },
    thickness: 0.5,
  });

  // Horizontal metadata strip divider
  page.drawLine({
    color: border,
    end: { x: RIGHT_X, y: stripTopY },
    start: { x: MARGIN_X, y: stripTopY },
    thickness: 0.5,
  });

  // Left column text
  drawText(page, bold, "BILL TO", leftColX, y - 16, 7.5, skyDark);
  let ly = y - 32;
  for (const line of customerLines) {
    drawText(page, bold, line, leftColX, ly, 11, navy);
    ly -= 14;
  }
  drawText(page, regular, snapshot.customerPhone || "-", leftColX, ly, 9, body);
  if (methodsDisplay.length > 0) {
    drawText(
      page,
      regular,
      `Payment: ${methodsDisplay}`,
      leftColX,
      ly - 13,
      8.5,
      body,
    );
  }

  // Right column text
  drawText(page, bold, "VEHICLE & SERVICE", rightColX, y - 16, 7.5, skyDark);
  let ry = y - 32;
  for (const line of vehicleLines) {
    drawText(page, bold, line, rightColX, ry, 9.5, navy);
    ry -= 13;
  }
  drawText(
    page,
    regular,
    `Handled by ${snapshot.staffName || "-"}`,
    rightColX,
    ry,
    8.5,
    body,
  );

  // Bottom strip metadata
  const serviceWindow = formatServiceWindow(
    snapshot.washStartedAt,
    snapshot.washCompletedAt,
    timeZone,
  );
  const durationDisplay = formatDuration(snapshot.washDurationSeconds);
  const stripTextY = cardBottomY + 9.5;
  drawText(page, regular, `Service: ${serviceWindow}`, leftColX, stripTextY, 8, muted);
  drawRightText(
    page,
    regular,
    `Duration: ${durationDisplay}`,
    RIGHT_X - 14,
    stripTextY,
    8,
    muted,
  );

  y = cardBottomY - 22;

  // Line Items Table
  const colIndexX = MARGIN_X + 10;
  const colDescX = MARGIN_X + 36;
  const colDescMaxW = 230;
  const colQtyRightX = 350;
  const colRateRightX = 442;
  const colAmountRightX = RIGHT_X - 10;

  const drawTableHeader = (): void => {
    page.drawRectangle({
      color: navy,
      height: 26,
      width: CONTENT_W,
      x: MARGIN_X,
      y: y - 26,
    });
    const textY = y - 16;
    drawText(page, bold, "#", colIndexX, textY, 7.5, white);
    drawText(page, bold, "DESCRIPTION", colDescX, textY, 7.5, white);
    drawRightText(page, bold, "QTY", colQtyRightX, textY, 7.5, white);
    drawRightText(page, bold, "RATE", colRateRightX, textY, 7.5, white);
    drawRightText(page, bold, "AMOUNT", colAmountRightX, textY, 7.5, white);
    y -= 26;
  };

  drawTableHeader();

  snapshot.items.forEach((item, index) => {
    const descLines = wrapText(regular, item.name, 9, colDescMaxW);
    const lines = descLines.length > 0 ? descLines : ["-"];
    const rowH = Math.max(28, lines.length * 12 + 14);

    if (y - rowH < 100) {
      const next = addPage();
      page = next.page;
      y = next.y;
      drawTableHeader();
    }

    const rowBottomY = y - rowH;
    if (index % 2 === 1) {
      page.drawRectangle({
        color: surface,
        height: rowH,
        width: CONTENT_W,
        x: MARGIN_X,
        y: rowBottomY,
      });
    }

    const firstBaselineY = y - 17;
    drawText(
      page,
      regular,
      String(index + 1).padStart(2, "0"),
      colIndexX,
      firstBaselineY,
      8.5,
      muted,
    );
    let dy = firstBaselineY;
    for (const line of lines) {
      drawText(page, regular, line, colDescX, dy, 9, ink);
      dy -= 12;
    }
    drawRightText(
      page,
      regular,
      String(item.quantity),
      colQtyRightX,
      firstBaselineY,
      9,
      body,
    );
    drawRightText(
      page,
      regular,
      formatMoney(item.unitPriceMinor, snapshot.currencyCode),
      colRateRightX,
      firstBaselineY,
      8.5,
      body,
    );
    drawRightText(
      page,
      bold,
      formatMoney(item.totalMinor, snapshot.currencyCode),
      colAmountRightX,
      firstBaselineY,
      8.5,
      navy,
    );

    page.drawLine({
      color: border,
      end: { x: RIGHT_X, y: rowBottomY },
      start: { x: MARGIN_X, y: rowBottomY },
      thickness: 0.5,
    });
    y = rowBottomY;
  });

  // Side-by-side Bottom Summary Section
  y -= 24;
  if (y < 235) {
    const next = addPage();
    page = next.page;
    y = next.y;
  }

  const summaryTopY = y;

  // Left card: Payment & Loyalty Note
  const noteX = MARGIN_X;
  const noteW = 236;
  const noteInnerX = noteX + 14;
  const noteMaxW = noteW - 26;

  const thankYouLines = wrapText(
    regular,
    snapshot.thankYouMessage.trim() || "Thank you for choosing us.",
    8.5,
    noteMaxW,
  );
  const statusLine =
    methodsDisplay.length > 0
      ? `Status: ${statusLabel} (${methodsDisplay})`
      : `Status: ${statusLabel}`;

  const hasReferral =
    snapshot.referralCode !== null && snapshot.referralCode.trim().length > 0;
  const noteContentH =
    18 + // eyebrow
    16 + // status
    (hasReferral ? 34 : 6) +
    thankYouLines.length * 12 +
    14;
  const noteH = Math.max(92, noteContentH);
  const noteBottomY = summaryTopY - noteH;

  page.drawRectangle({
    borderColor: border,
    borderWidth: 0.75,
    color: surface,
    height: noteH,
    width: noteW,
    x: noteX,
    y: noteBottomY,
  });
  page.drawRectangle({
    color: sky,
    height: noteH,
    width: 3,
    x: noteX,
    y: noteBottomY,
  });

  let ny = summaryTopY - 17;
  drawText(page, bold, "PAYMENT & NOTES", noteInnerX, ny, 7.5, skyDark);
  ny -= 16;
  drawText(page, bold, statusLine, noteInnerX, ny, 8.5, navy);

  if (hasReferral && snapshot.referralCode !== null) {
    ny -= 18;
    drawText(
      page,
      bold,
      `Referral Code: ${snapshot.referralCode.trim()}`,
      noteInnerX,
      ny,
      9.5,
      navy,
    );
    ny -= 11;
    drawText(
      page,
      regular,
      "Share with a friend on their first visit.",
      noteInnerX,
      ny,
      7.5,
      muted,
    );
    ny -= 16;
  } else {
    ny -= 16;
  }

  for (const line of thankYouLines) {
    drawText(page, regular, line, noteInnerX, ny, 8.5, body);
    ny -= 12;
  }

  // Right column: Financial Totals Block
  const totalsX = 304;
  const totalsW = RIGHT_X - totalsX;
  const totalsLabelX = totalsX + 10;
  const totalsValRightX = RIGHT_X - 10;
  let ty = summaryTopY - 12;

  const washCardDiscount = snapshot.washCardDiscountMinor ?? 0;
  const couponDiscount = snapshot.couponDiscountMinor ?? 0;
  const referralDiscount = snapshot.referralDiscountMinor ?? 0;
  const rewardDiscount = snapshot.rewardDiscountMinor ?? 0;
  const manualDiscount = snapshot.manualDiscountMinor ?? 0;

  const discountRows: Array<{ readonly label: string; readonly amount: number }> = [];
  if (washCardDiscount > 0) {
    discountRows.push({ label: "Wash Card", amount: -washCardDiscount });
  }
  if (couponDiscount > 0) {
    discountRows.push({ label: "Coupon", amount: -couponDiscount });
  }
  if (referralDiscount > 0) {
    discountRows.push({ label: "Referral", amount: -referralDiscount });
  }
  if (rewardDiscount > 0) {
    discountRows.push({ label: "Reward", amount: -rewardDiscount });
  }
  if (manualDiscount > 0) {
    discountRows.push({ label: "Manual discount", amount: -manualDiscount });
  }
  if (discountRows.length === 0 && snapshot.discountMinor > 0) {
    discountRows.push({ label: "Discount", amount: -snapshot.discountMinor });
  }

  const drawTotalLine = (
    label: string,
    amountMinor: number,
    options?: {
      readonly isBold?: boolean;
      readonly labelColor?: ReturnType<typeof rgb>;
      readonly size?: number;
      readonly valueColor?: ReturnType<typeof rgb>;
    },
  ): void => {
    const f = options?.isBold ? bold : regular;
    const size = options?.size ?? 8.5;
    drawText(
      page,
      f,
      label,
      totalsLabelX,
      ty,
      size,
      options?.labelColor ?? muted,
    );
    drawRightText(
      page,
      f,
      formatMoney(amountMinor, snapshot.currencyCode),
      totalsValRightX,
      ty,
      size,
      options?.valueColor ?? ink,
    );
    ty -= 18;
  };

  drawTotalLine("Subtotal", snapshot.subtotalMinor);
  for (const row of discountRows) {
    drawTotalLine(row.label, row.amount, { valueColor: emeraldText });
  }
  if (isTaxInvoice) {
    drawTotalLine("Tax", snapshot.taxMinor);
  }
  const roundingMinor = snapshot.roundingMinor ?? 0;
  if (roundingMinor !== 0) {
    drawTotalLine("Rounding", roundingMinor);
  }

  // Highlighted TOTAL bar
  ty -= 4;
  const totalBarH = 28;
  const totalBarBottomY = ty - (totalBarH - 10);
  page.drawRectangle({
    color: navy,
    height: totalBarH,
    width: totalsW,
    x: totalsX,
    y: totalBarBottomY,
  });
  const totalTextY = totalBarBottomY + 9.5;
  drawText(page, bold, "TOTAL", totalsLabelX, totalTextY, 10.5, white);
  drawRightText(
    page,
    bold,
    formatMoney(snapshot.totalMinor, snapshot.currencyCode),
    totalsValRightX,
    totalTextY,
    10.5,
    white,
  );
  ty = totalBarBottomY - 17;

  const isFullyPaid =
    snapshot.paidMinor > 0 && snapshot.balanceMinor === 0;
  drawTotalLine("Amount Paid", snapshot.paidMinor, {
    labelColor: body,
    valueColor: isFullyPaid ? emeraldText : ink,
  });
  drawTotalLine("Balance Due", snapshot.balanceMinor, {
    isBold: true,
    labelColor: navy,
    size: 9.5,
    valueColor: snapshot.balanceMinor > 0 ? roseText : navy,
  });

  const tipMinor = snapshot.tipMinor ?? 0;
  if (tipMinor > 0) {
    page.drawLine({
      color: border,
      end: { x: RIGHT_X, y: ty + 10 },
      start: { x: totalsX, y: ty + 10 },
      thickness: 0.5,
    });
    ty -= 2;
    drawTotalLine("Tip Received", tipMinor, { labelColor: body });
    drawTotalLine("Total Received", snapshot.paidMinor + tipMinor, {
      isBold: true,
      labelColor: navy,
      size: 9.5,
      valueColor: navy,
    });
  }

  // Anchored footer on every page
  const rawTerms = snapshot.terms.trim();
  const displayTerms =
    rawTerms.length === 0 || rawTerms === LEGACY_TERMS
      ? "Computer-generated invoice. No signature required."
      : rawTerms;
  const termsLines = wrapText(regular, displayTerms, 7, 370).slice(0, 2);
  const footerText = snapshot.footer.trim();
  const footerLines =
    footerText.length > 0
      ? wrapText(regular, footerText, 7.5, 370).slice(0, 2)
      : [];
  const showPoweredBy = !footerText.toLowerCase().includes("washpro");

  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    p.drawLine({
      color: border,
      end: { x: RIGHT_X, y: 66 },
      start: { x: MARGIN_X, y: 66 },
      thickness: 0.75,
    });
    let fy = 53;
    for (const line of termsLines) {
      drawText(p, regular, line, MARGIN_X, fy, 7, muted);
      fy -= 10;
    }
    for (const line of footerLines) {
      drawText(p, regular, line, MARGIN_X, fy - 1, 7.5, body);
      fy -= 11;
    }
    drawRightText(
      p,
      regular,
      `Page ${idx + 1} of ${totalPages}`,
      RIGHT_X,
      53,
      7.5,
      muted,
    );
    if (showPoweredBy) {
      drawRightText(p, regular, "Powered by WashPro", RIGHT_X, 40, 7, skyDark);
    }
  });

  document.setTitle(`Invoice ${snapshot.invoiceNumber}`);
  document.setAuthor(snapshot.businessName);
  document.setCreator("WashPro");
  document.setSubject(`Car wash invoice ${snapshot.invoiceNumber}`);
  return document.save({ addDefaultPage: false, useObjectStreams: false });
}

export interface ResolveInvoicePdfInput {
  readonly businessLogoAssetId: string | null;
  readonly invoiceSnapshotJson: string;
  readonly organizationId: string;
  readonly pdfAssetId: string | null;
}

function isInvoicePdfSnapshot(value: unknown): value is InvoicePdfSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate["invoiceNumber"] === "string" &&
    typeof candidate["businessName"] === "string" &&
    typeof candidate["customerName"] === "string" &&
    Array.isArray(candidate["items"])
  );
}

export async function resolveInvoicePdfBytes(
  env: Env,
  input: ResolveInvoicePdfInput,
): Promise<Uint8Array> {
  if (input.pdfAssetId === null) {
    throw new ApiError(404, "RESOURCE_NOT_FOUND", "Invoice PDF not found.");
  }
  const asset = await env.DB.prepare(
    "SELECT object_key, upload_status FROM file_assets WHERE id = ? AND organization_id = ? AND asset_type = 'INVOICE_PDF'",
  )
    .bind(input.pdfAssetId, input.organizationId)
    .first<{ readonly object_key: string; readonly upload_status: string }>();
  if (asset === null) {
    throw new ApiError(404, "RESOURCE_NOT_FOUND", "Invoice PDF not found.");
  }
  if (asset.upload_status === "READY") {
    const object = await env.INVOICES.get(asset.object_key);
    if (object === null) {
      throw new ApiError(
        503,
        "INVOICE_GENERATION_FAILED",
        "The invoice file is temporarily unavailable.",
      );
    }
    return new Uint8Array(await object.arrayBuffer());
  }
  if (asset.upload_status === "DELETED") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.invoiceSnapshotJson);
    } catch {
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Invoice PDF not found.");
    }
    if (!isInvoicePdfSnapshot(parsed)) {
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Invoice PDF not found.");
    }
    let logo: InvoiceLogo | undefined;
    if (input.businessLogoAssetId !== null) {
      const logoAsset = await env.DB.prepare(
        "SELECT object_key, mime_type FROM file_assets WHERE id = ? AND organization_id = ? AND asset_type = 'BUSINESS_LOGO' AND upload_status = 'READY'",
      )
        .bind(input.businessLogoAssetId, input.organizationId)
        .first<{ readonly mime_type: string; readonly object_key: string }>();
      if (
        logoAsset !== null &&
        (logoAsset.mime_type === "image/png" ||
          logoAsset.mime_type === "image/jpeg")
      ) {
        const object = await env.UPLOADS.get(logoAsset.object_key);
        if (object !== null) {
          logo = {
            bytes: new Uint8Array(await object.arrayBuffer()),
            mimeType: logoAsset.mime_type,
          };
        }
      }
    }
    try {
      return await buildInvoicePdf(parsed, logo);
    } catch {
      throw new ApiError(
        503,
        "INVOICE_GENERATION_FAILED",
        "The invoice PDF could not be regenerated.",
      );
    }
  }
  throw new ApiError(404, "RESOURCE_NOT_FOUND", "Invoice PDF not found.");
}
