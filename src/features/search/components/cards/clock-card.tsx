"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { MINUTE_MS, minutesAheadOfUtc } from "@/features/search/lib/time-zone";
import type { ClockCard } from "@/features/search/types";

/** A running clock for another place. */
export function ClockCardPanel({ card: { place, zone } }: { card: ClockCard }) {
  const t = useTranslations("Search");
  const format = useFormatter();
  const now = useNow({ updateInterval: 1_000 });
  // Only the browser knows where the reader is.
  const [difference, setDifference] = useState<number>();
  const minute = Math.floor(now.getTime() / MINUTE_MS);

  useEffect(() => {
    const date = new Date(minute * MINUTE_MS);
    setDifference(minutesAheadOfUtc(date, zone) - minutesAheadOfUtc(date));
  }, [minute, zone]);

  const describeDifference = (minutes: number) => {
    if (!minutes) return t("clockSame");
    const amount = Math.abs(minutes);
    return t(minutes > 0 ? "clockAhead" : "clockBehind", {
      difference: t("clockHours", {
        hours: Math.floor(amount / 60),
        minutes: amount % 60,
      }).trim(),
    });
  };

  return (
    <div className="rounded-3xl bg-selected px-5 py-5 text-selected-foreground md:-mx-5">
      <h2 className="text-sm leading-5 opacity-75">{place}</h2>
      {/* The server's clock is a moment behind. */}
      <p
        className="text-[40px] leading-[48px] tracking-[-0.03em] tabular-nums"
        suppressHydrationWarning
      >
        {format.dateTime(now, {
          timeZone: zone,
          hour: "numeric",
          minute: "2-digit",
          second: "2-digit",
        })}
      </p>
      <p className="text-sm leading-5 opacity-75" suppressHydrationWarning>
        {format.dateTime(now, {
          timeZone: zone,
          weekday: "long",
          day: "numeric",
          month: "long",
        })}
        {difference === undefined ? null : (
          <span className="appear"> · {describeDifference(difference)}</span>
        )}
      </p>
    </div>
  );
}
