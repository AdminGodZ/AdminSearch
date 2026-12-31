"use client";

import { useLocale } from "next-intl";

import { localizeTimes } from "@/features/search/lib/time-zone";
import type { OpeningDay } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** When a place is open in the next seven days, from today on. */
export function OpeningHours({
  days,
  label,
}: {
  days: OpeningDay[];
  label: string;
}) {
  const locale = useLocale();

  return (
    <table className="w-full rounded-2xl bg-raised text-[13px] leading-5">
      <caption className="sr-only">{label}</caption>
      <tbody>
        {days.map(({ name, notes, times }, index) => (
          <tr
            key={name}
            className={cn(
              "align-top *:py-1 first:*:pt-2.5 last:*:pb-2.5",
              !index && "font-medium text-foreground",
            )}
          >
            <th
              scope="row"
              className="pr-3 pl-3.5 text-left [font-weight:inherit] wrap-break-word"
            >
              {name}
              {notes.map((note) => (
                <span
                  key={note}
                  className="block text-xs leading-4 font-normal text-pretty text-muted-foreground"
                >
                  {note}
                </span>
              ))}
            </th>
            <td className="pr-3.5 text-right tabular-nums">
              {times.map((time) => (
                <span key={time} className="block whitespace-nowrap">
                  {localizeTimes(time, locale)}
                </span>
              ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
