/**
 * Google writes "5:00 AM" or "5 AM" in every language unless the search is for another
 * country. Where nobody does that, it becomes "05:00".
 */
export function localizeTimes(text: string, locale: string) {
  const { hourCycle } = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
  }).resolvedOptions();
  if (hourCycle !== "h23") return text;

  return text.replace(
    /\b(\d{1,2})(?::(\d{2}))?\s?([AP])M\b/gu,
    (_, hour: string, minute = "00", half: string) =>
      `${String((Number(hour) % 12) + (half === "P" ? 12 : 0)).padStart(2, "0")}:${minute}`,
  );
}

export const MINUTE_MS = 60_000;

/** How far the clocks of a zone are ahead of UTC; undefined: this device's. */
export function minutesAheadOfUtc(date: Date, timeZone?: string) {
  const { day, hour, minute, month, year } = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    })
      .formatToParts(date)
      .map(({ type, value }) => [type, Number(value)]),
  );
  return (
    Date.UTC(year, month - 1, day, hour, minute) / MINUTE_MS -
    Math.floor(date.getTime() / MINUTE_MS)
  );
}
