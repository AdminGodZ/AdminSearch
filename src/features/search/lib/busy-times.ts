import type { BusyTimes } from "../types.ts";

/**
 * The hours from the first to the last one in which anybody comes on any day.
 * A day may go on after midnight: 6, 7, …, 23, 0, 1.
 */
export function getOpenHours(days: BusyTimes["days"]) {
  const longest = days.reduce(
    (best, day) => (day.hours.length > best.length ? day.hours : best),
    [] as BusyTimes["days"][number]["hours"],
  );
  const hours = longest.map(({ hour }) => hour);
  const isBusy = (hour: number) =>
    days.some((day) =>
      day.hours.some((entry) => entry.hour === hour && entry.level > 0),
    );
  return hours.slice(hours.findIndex(isBusy), hours.findLastIndex(isBusy) + 1);
}
