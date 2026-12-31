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
