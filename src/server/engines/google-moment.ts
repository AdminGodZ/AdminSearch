// Google often writes when something happens in words only, in the time zone
// of whoever asked: "Sat, Jan 2, 10:00 AM", "Tomorrow, 8:00 PM", "Sa., 2.1.,
// 16:00". The reader may live elsewhere, so this finds the moment itself.

import {
  MINUTE_MS,
  minutesAheadOfUtc,
} from "../../features/search/lib/time-zone.ts";

const DAY_MS = 1_440 * MINUTE_MS;

type Words = {
  /** Language of the text, for example "de". */
  language: string;
  /** Time zone of the text, for example "Europe/Zurich". */
  zone: string;
};

/** The month whose name is in the text, from 0. */
function readMonth(text: string, language: string) {
  for (const month of ["long", "short"] as const) {
    const format = new Intl.DateTimeFormat(language, {
      month,
      timeZone: "UTC",
    });

    for (let index = 0; index < 12; index += 1) {
      const name = format
        .format(Date.UTC(2026, index, 1))
        .replace(/\.$/u, "")
        .toLocaleLowerCase(language);
      if (text.includes(name)) return index;
    }
  }

  return undefined;
}

/** The day as midnight in UTC; `today` is one as well. */
function readDay(text: string, language: string, today: number) {
  const relative = new Intl.RelativeTimeFormat(language, { numeric: "auto" });

  for (const distance of [-1, 0, 1]) {
    if (text.includes(relative.format(distance, "day"))) {
      return today + distance * DAY_MS;
    }
  }

  const numbers = /\b(\d{1,2})\.\s?(\d{1,2})\b/u.exec(text);
  const month = numbers ? Number(numbers[2]) - 1 : readMonth(text, language);
  const day = Number(numbers?.[1] ?? /\b\d{1,2}\b/u.exec(text)?.[0]);
  if (month === undefined || month > 11 || !day || day > 31) return undefined;

  // No year is said when it is clear which one.
  const year = new Date(today).getUTCFullYear();
  return [year - 1, year, year + 1]
    .map((value) => Date.UTC(value, month, day))
    .toSorted((a, b) => Math.abs(a - today) - Math.abs(b - today))[0];
}

/** The ISO time that a text means, or undefined if it says no time of day. */
export function readMoment(
  text: string,
  { language, zone }: Words,
  now = new Date(),
): string | undefined {
  const clock = /\b([01]?\d|2[0-3]):([0-5]\d)(?:\s?([ap])m\b)?/iu.exec(text);
  if (!clock) return undefined;

  try {
    const today =
      Math.floor(
        (now.getTime() + minutesAheadOfUtc(now, zone) * MINUTE_MS) / DAY_MS,
      ) * DAY_MS;
    const day = readDay(
      text.replace(clock[0], "").toLocaleLowerCase(language),
      language,
      today,
    );
    if (day === undefined) return undefined;

    const [, hour, minute, half] = clock;
    const minutes =
      (half
        ? (Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0)
        : Number(hour)) *
        60 +
      Number(minute);
    const local = day + minutes * MINUTE_MS;
    const moment = new Date(
      local - minutesAheadOfUtc(new Date(local), zone) * MINUTE_MS,
    );
    // The clocks may have changed in between.
    return new Date(
      local - minutesAheadOfUtc(moment, zone) * MINUTE_MS,
    ).toISOString();
  } catch {
    // An unknown language or time zone.
    return undefined;
  }
}
