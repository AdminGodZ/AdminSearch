"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type PointerEvent, useState } from "react";

import { localizeTimes } from "@/features/search/lib/time-zone";
import type { PriceChart as Chart, PriceChange } from "@/features/search/types";
import { cn } from "@/lib/utils";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** So many times fit below a chart on a phone. */
const NARROW_TIMES = 4;

const strokes = {
  up: "stroke-rise",
  down: "stroke-fall",
  flat: "stroke-muted-foreground",
};
const fills = {
  up: "fill-rise/10",
  down: "fill-fall/10",
  flat: "fill-muted-foreground/10",
};
const dots = {
  up: "bg-rise",
  down: "bg-fall",
  flat: "bg-muted-foreground",
};

/** How much of a chart a label takes up: its width and height with a margin. */
const LABEL_WIDTH = 0.4;
const LABEL_HEIGHT = 18;
/** Where labels can be, from the best place on: 1 is the right end. */
const LABEL_PLACES = [1, 0, 0.75, 0.5, 0.25];
const LABEL_SAMPLES = 12;

type Spot = { x: number; y: number };

/** How high a line is at `x`, between two of its points. */
function lineAt(line: Spot[], x: number) {
  const index = line.findIndex((spot) => spot.x >= x);
  const after = line[index] ?? line.at(-1);
  const before = line[index - 1] ?? after;
  if (!after || !before) return undefined;
  if (after.x <= before.x) return after.y;
  return (
    before.y + ((x - before.x) / (after.x - before.x)) * (after.y - before.y)
  );
}

/**
 * Where the label of a level is out of the way of the line of the prices.
 * Heights are percentages from the top.
 */
function placeLabel(level: number, line: Spot[]) {
  let best = { x: 1, isBelow: level < 50, room: -1 };

  for (const x of LABEL_PLACES) {
    for (const isBelow of [false, true]) {
      const middle = level + (isBelow ? LABEL_HEIGHT : -LABEL_HEIGHT) / 2;
      if (Math.abs(middle - 50) + LABEL_HEIGHT / 2 > 50) continue;

      const distances = Array.from({ length: LABEL_SAMPLES + 1 }, (_, step) => {
        const at = x * (1 - LABEL_WIDTH) + (step / LABEL_SAMPLES) * LABEL_WIDTH;
        return Math.abs((lineAt(line, at) ?? 0) - middle);
      });
      // More room than it needs does not make a place better.
      const room = Math.min(LABEL_HEIGHT, ...distances);
      if (room > best.room) best = { x, isBelow, room };
    }
  }

  return best;
}

/** A price over time. The line and its labels come from the engine's page. */
export function PriceChart({
  chart: { lines, period, previousClose, prices, span, times },
  className,
  formatPrice,
  trend,
}: {
  chart: Chart;
  className?: string;
  formatPrice: (price: number) => string;
  trend: PriceChange["trend"];
}) {
  const t = useTranslations("Search");
  const format = useFormatter();
  const locale = useLocale();
  const [pointed, setPointed] = useState<number>();
  const all = lines.flatMap(({ isOutside, points }) =>
    points.map(([at, price]) => ({ at, price, isOutside })),
  );
  const low = Math.min(...prices.map(({ price }) => price));
  const high = Math.max(...prices.map(({ price }) => price));
  const heightOf = (price: number) => ((high - price) / (high - low)) * 100;
  const first = all[0];
  const last = all.at(-1);
  if (!first || !last) return null;

  const point = pointed === undefined ? undefined : all[pointed];
  const closeLabel =
    previousClose === undefined
      ? undefined
      : placeLabel(
          heightOf(previousClose),
          all.map(({ at, price }) => ({ x: at, y: heightOf(price) })),
        );

  const describeTime = (at: number) => {
    if (!span) return undefined;
    const value = span.from + at * (span.to - span.from);
    return span.unit === "minute"
      ? format.dateTime(new Date(Math.round(value) * MINUTE_MS), {
          timeZone: "UTC",
          hour: "numeric",
          minute: "2-digit",
        })
      : format.dateTime(new Date(Math.floor(value) * DAY_MS), {
          timeZone: "UTC",
          day: "numeric",
          month: "short",
        });
  };

  const handlePointer = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const at = (event.clientX - left) / width;
    let nearest = 0;
    for (const [index, item] of all.entries()) {
      if (Math.abs(item.at - at) < Math.abs((all[nearest]?.at ?? 0) - at)) {
        nearest = index;
      }
    }
    setPointed(nearest);
  };

  // Makes room for the others.
  const longestLabel = prices.reduce(
    (longest, { label }) => (label.length > longest.length ? label : longest),
    "",
  );
  const summary = {
    start: formatPrice(first.price),
    end: formatPrice(last.price),
  };

  return (
    <figure
      className={cn("text-xs leading-4 text-muted-foreground", className)}
      aria-label={
        period
          ? t("priceChart", { ...summary, period })
          : t("priceChartPlain", summary)
      }
    >
      <div aria-hidden="true" className="flex tabular-nums">
        <div className="min-w-0 flex-1">
          <div
            className="relative h-36 touch-pan-y"
            onPointerMove={handlePointer}
            onPointerLeave={() => setPointed(undefined)}
          >
            {prices.map(({ label, price }) => (
              <span
                key={label}
                className="absolute inset-x-0 h-px bg-border"
                style={{ top: `${heightOf(price)}%` }}
              />
            ))}
            <svg
              aria-hidden="true"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full overflow-visible"
            >
              {lines.map(({ isOutside, points }) => {
                const line = points
                  .map(([at, price]) => `${at * 100} ${heightOf(price)}`)
                  .join("L");
                const start = (points[0]?.[0] ?? 0) * 100;
                const end = (points.at(-1)?.[0] ?? 0) * 100;
                return (
                  <g key={start} className="fill-none">
                    {isOutside ? null : (
                      <path
                        d={`M${line}L${end} 100L${start} 100Z`}
                        className={fills[trend]}
                      />
                    )}
                    <path
                      d={`M${line}`}
                      className={
                        isOutside
                          ? "stroke-muted-foreground/60"
                          : strokes[trend]
                      }
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })}
              {previousClose === undefined ? null : (
                <path
                  d={`M0 ${heightOf(previousClose)}H100`}
                  className="stroke-muted-foreground"
                  strokeWidth={1.5}
                  strokeDasharray="6 4"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
            {previousClose === undefined || !closeLabel ? null : (
              <span
                className="absolute px-1 whitespace-nowrap"
                style={{
                  left: `${closeLabel.x * 100}%`,
                  top: `${heightOf(previousClose)}%`,
                  translate: `${closeLabel.x * -100}% ${closeLabel.isBelow ? "4px" : "calc(-100% - 4px)"}`,
                }}
              >
                {t("previousClose", { price: formatPrice(previousClose) })}
              </span>
            )}
            {point ? (
              <>
                <span
                  className="absolute inset-y-0 w-px bg-muted-foreground/50"
                  style={{ left: `${point.at * 100}%` }}
                />
                <span
                  className={cn(
                    "absolute size-2.5 -translate-1/2 rounded-full",
                    point.isOutside ? dots.flat : dots[trend],
                  )}
                  style={{
                    left: `${point.at * 100}%`,
                    top: `${heightOf(point.price)}%`,
                  }}
                />
                <span
                  className="absolute -top-2 rounded-lg bg-popover px-2 py-1 whitespace-nowrap shadow-pop"
                  style={{
                    left: `${point.at * 100}%`,
                    translate: `${point.at * -100}%`,
                  }}
                >
                  <span className="font-medium text-foreground">
                    {formatPrice(point.price)}
                  </span>{" "}
                  {describeTime(point.at)}
                </span>
              </>
            ) : null}
          </div>
          <div className="relative mt-2 h-4 whitespace-nowrap">
            {times.map(({ at, label }, index) => (
              <span
                key={label}
                className={cn(
                  "absolute",
                  index % Math.ceil(times.length / NARROW_TIMES) &&
                    "max-sm:hidden",
                )}
                // Labels at the ends stay inside.
                style={{ left: `${at * 100}%`, translate: `${at * -100}%` }}
              >
                {localizeTimes(label, locale)}
              </span>
            ))}
          </div>
        </div>
        <div className="relative h-36 pl-2">
          <span className="invisible">{longestLabel}</span>
          {prices.map(({ label, price }) => (
            <span
              key={label}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: `${heightOf(price)}%` }}
            >
              {label}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
