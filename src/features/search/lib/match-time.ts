import { useSyncExternalStore } from "react";

import { MINUTE_MS, minutesAheadOfUtc } from "./time-zone.ts";

const DAY_MS = 1_440 * MINUTE_MS;
/** A day that is further away needs its year. */
const YEAR_DAYS = 300;

function noChanges() {
  return () => undefined;
}

/** False on the server, which does not know where the reader is. */
export function useIsBrowser() {
  return useSyncExternalStore(
    noChanges,
    () => true,
    () => false,
  );
}

/** Days since 1970 on the calendar of a time zone; undefined: this device's. */
function dayNumber(date: Date, timeZone?: string) {
  return Math.floor(
    (date.getTime() + minutesAheadOfUtc(date, timeZone) * MINUTE_MS) / DAY_MS,
  );
}

function capitalize(text: string, locale: string) {
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

/** When a match starts, for whoever reads it: "Tomorrow" and "8:00 PM". */
export function describeStart(
  start: string,
  locale: string,
  now = new Date(),
  timeZone?: string,
) {
  const date = new Date(start);
  const distance = dayNumber(date, timeZone) - dayNumber(now, timeZone);

  return {
    day:
      Math.abs(distance) < 2
        ? capitalize(
            new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
              distance,
              "day",
            ),
            locale,
          )
        : new Intl.DateTimeFormat(locale, {
            timeZone,
            day: "numeric",
            month: "short",
            ...(Math.abs(distance) < YEAR_DAYS
              ? { weekday: "short" }
              : { year: "numeric" }),
          }).format(date),
    time: new Intl.DateTimeFormat(locale, {
      timeZone,
      hour: "numeric",
      minute: "2-digit",
    }).format(date),
  };
}

/**
 * When something starts, on the clock of the reader. The server does not know
 * that clock: its text is hidden and only keeps the space free, and the browser
 * has to start with the very same text.
 */
export function useStart(start: string | undefined, locale: string) {
  const isBrowser = useIsBrowser();
  if (!start) return undefined;

  return {
    ...describeStart(start, locale, new Date(), isBrowser ? undefined : "UTC"),
    className: isBrowser ? undefined : "invisible",
  };
}
