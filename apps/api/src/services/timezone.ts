export const DEFAULT_TIMEZONE = "Asia/Kolkata";

function resolveTimeZone(timeZone: string | undefined): string {
  const candidate = (timeZone ?? "").trim() || DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: candidate }).format(
      new Date(),
    );
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

export function addDays(date: string, days: number): string {
  const [yearText, monthText, dayText] = date.split("-");
  const next = new Date(
    Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText) + days),
  );
  return next.toISOString().slice(0, 10);
}

export function zonedMidnightUtc(date: string, timeZone: string): number {
  const resolvedTz = resolveTimeZone(timeZone);
  const [yearText, monthText, dayText] = date.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const probe = new Date(Date.UTC(year, month - 1, day, 12));
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone: resolvedTz,
    year: "numeric",
  }).formatToParts(probe);
  const get = (type: string): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const wallClock = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  const offsetMs = wallClock - probe.getTime();
  return Date.UTC(year, month - 1, day) - offsetMs;
}

export function zonedDateRangeUtc(
  from: string,
  to: string,
  timeZone: string,
): { readonly fromUtc: string; readonly toExclusiveUtc: string } {
  const resolvedTz = resolveTimeZone(timeZone);
  return {
    fromUtc: new Date(zonedMidnightUtc(from, resolvedTz)).toISOString(),
    toExclusiveUtc: new Date(
      zonedMidnightUtc(addDays(to, 1), resolvedTz),
    ).toISOString(),
  };
}

export function formatLocalDate(
  isoTimestamp: string,
  timeZone: string,
): string {
  const resolvedTz = resolveTimeZone(timeZone);
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: resolvedTz,
    year: "numeric",
  }).format(date);
}

export function zonedTodayDate(timeZone: string, now = new Date()): string {
  return formatLocalDate(now.toISOString(), timeZone);
}
