"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";

import { getOpenHours } from "@/features/search/lib/busy-times";
import type { BusyTimes } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Every so many hours there is room for a label. */
const LABEL_STEP = 3;
/** An hour with hardly anybody still has a bar. */
const MIN_HEIGHT = 3;

/** How many people are usually at a place, hour by hour. */
export function BusyTimesChart({
  busy: { days, live, stay, today },
  className,
}: {
  busy: BusyTimes;
  className?: string;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const id = useId();
  const [selected, setSelected] = useState(today);
  const [pointed, setPointed] = useState<number>();
  const hours = useMemo(() => getOpenHours(days), [days]);
  const formatHour = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      timeZone: "UTC",
    });
    return (hour: number) => format.format(Date.UTC(2026, 0, 1, hour));
  }, [locale]);

  const day = days[selected];
  const bars = hours.map(
    (hour) =>
      day?.hours.find((entry) => entry.hour === hour) ?? { hour, level: 0 },
  );
  const now = selected === today ? live : undefined;
  const busiest = bars.reduce(
    (best, bar) => (bar.level > (best?.level ?? 0) ? bar : best),
    undefined as (typeof bars)[number] | undefined,
  );
  const chosen = bars.find(({ hour }) => hour === pointed);

  return (
    <section aria-labelledby={`${id}-title`} className={className}>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h3 id={`${id}-title`} className="text-muted-foreground">
          {t("busyTimes")}
        </h3>
        <fieldset className="-mr-1.5 flex text-xs font-medium">
          <legend className="sr-only">{t("busyDay")}</legend>
          {days.map(({ name, short }, index) => (
            <button
              key={name}
              type="button"
              aria-label={name}
              aria-pressed={selected === index}
              onClick={() => setSelected(index)}
              className="h-8 min-w-8 cursor-pointer rounded-full px-1.5 text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
            >
              {short}
            </button>
          ))}
        </fieldset>
      </div>

      <p className="mt-1.5 min-h-5 text-[13px] leading-5 text-pretty text-foreground">
        {chosen ? (
          <>
            <span className="font-medium">{formatHour(chosen.hour)}</span>
            {" · "}
            {chosen.text ?? t("busyNobody")}
          </>
        ) : now ? (
          <>
            <span
              aria-hidden="true"
              className="mr-1.5 inline-block size-2 rounded-full bg-primary"
            />
            <span className="font-medium">{t("busyNow")}</span>
            {" · "}
            {now.text}
          </>
        ) : busiest ? (
          t("busiest", { time: formatHour(busiest.hour) })
        ) : (
          t("busyUnknown")
        )}
      </p>

      {busiest ? (
        <>
          <ul className="sr-only">
            {bars.map(({ hour, text }) =>
              text ? (
                <li key={hour}>
                  {formatHour(hour)}: {text}
                </li>
              ) : null,
            )}
          </ul>
          <div
            aria-hidden="true"
            className="mt-2"
            onPointerLeave={() => setPointed(undefined)}
          >
            <div className="flex h-16 items-stretch">
              {bars.map(({ hour, level }) => (
                <div
                  key={hour}
                  className="relative flex-1"
                  onPointerDown={() => setPointed(hour)}
                  onPointerEnter={() => setPointed(hour)}
                >
                  <Bar
                    level={level}
                    className={cn(
                      "bg-rain",
                      (chosen ? chosen.hour !== hour : now?.hour === hour) &&
                        "opacity-45",
                    )}
                  />
                  {now?.hour === hour ? (
                    <Bar
                      level={now.level}
                      className={cn(
                        "w-[calc(100%-6px)] max-w-5 bg-primary",
                        chosen && chosen.hour !== hour && "opacity-45",
                      )}
                    />
                  ) : null}
                </div>
              ))}
            </div>
            <div className="flex h-5 border-t border-border pt-1 text-[11px] leading-4 text-muted-foreground">
              {hours.map((hour, index) => (
                <span
                  key={hour}
                  className="relative flex-1 whitespace-nowrap tabular-nums"
                >
                  {hour % LABEL_STEP === 0 &&
                  index > 0 &&
                  index < hours.length - 1 ? (
                    <span className="absolute left-1/2 -translate-x-1/2">
                      {formatHour(hour).replace(/\s?Uhr$/u, "")}
                    </span>
                  ) : null}
                </span>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {stay ? (
        <p className="mt-1.5 text-xs leading-4 text-pretty text-muted-foreground">
          {stay}
        </p>
      ) : null}
    </section>
  );
}

function Bar({ className, level }: { className: string; level: number }) {
  return level > 0 ? (
    <span
      className={cn(
        "absolute bottom-0 left-1/2 w-[calc(100%-2px)] max-w-6 -translate-x-1/2 rounded-t-[4px] transition-[height,opacity] duration-200 ease-out",
        className,
      )}
      style={{ height: `${Math.max(level, MIN_HEIGHT)}%` }}
    />
  ) : null;
}
