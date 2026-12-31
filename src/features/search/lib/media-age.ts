import type { MediaItem } from "../types.ts";
import { MINUTE_MS } from "./time-zone.ts";

const HOUR = 60;
const DAY = 24 * HOUR;

/**
 * "5 hours ago", as of now. The words of the page are from when it was read,
 * which matters only on the first day.
 */
export function describeAge(
  { age, publishedAt }: Pick<MediaItem, "age" | "publishedAt">,
  locale: string,
  now = Date.now(),
) {
  const minutes = Math.floor((now - Date.parse(publishedAt ?? "")) / MINUTE_MS);
  if (!(minutes >= 1 && minutes < DAY)) return age;

  const words = new Intl.RelativeTimeFormat(locale);
  return minutes < HOUR
    ? words.format(-minutes, "minute")
    : words.format(-Math.floor(minutes / HOUR), "hour");
}
