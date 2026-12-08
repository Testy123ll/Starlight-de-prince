const nairaFormatter = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const lagosDateTimeFormatter = new Intl.DateTimeFormat("en-NG", {
  timeZone: "Africa/Lagos",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatNairaFromKobo(kobo: number): string {
  if (!Number.isSafeInteger(kobo)) {
    throw new RangeError("Money values must be integer kobo");
  }
  return nairaFormatter.format(kobo / 100);
}

export function nairaToKobo(naira: number): number {
  if (!Number.isFinite(naira) || naira < 0) {
    throw new RangeError("Naira amount must be a non-negative finite number");
  }
  return Math.round(naira * 100);
}

export function formatLagosDateTime(isoDate: string): string {
  return `${lagosDateTimeFormatter.format(new Date(isoDate))} WAT`;
}
