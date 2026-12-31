"use client";

import { ChevronDown, TriangleAlert } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  type PointerEvent,
  type Ref,
  useCallback,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  CardFooter,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import { WeatherIcon } from "@/features/search/components/cards/weather-icon";
import { localizeTimes } from "@/features/search/lib/time-zone";
import { formatTemperature, formatWind } from "@/features/search/lib/weather";
import type { WeatherCard, WeatherDay } from "@/features/search/types";
import type { UnitSystem } from "@/features/settings/lib/preferences";
import { updateStoredSettings } from "@/features/settings/lib/preferences-client";
import { cn } from "@/lib/utils";

const HOUR_WIDTH = 22;
/** Every so many hours there is room for a label. */
const LABEL_STEP = 3;
const CURVE_HEIGHT = 48;
const RAIN_HEIGHT = 32;
/** A day begins this far from the left edge once it has been chosen. */
const SCROLL_MARGIN = 20;
const SCROLL_MS = 700;

type Hour = WeatherCard["hours"][number];
type TimelineHandle = { show: (day: number) => void };

export function WeatherCardPanel({
  card: {
    condition,
    days,
    hours,
    humidity,
    now,
    place,
    selected,
    time,
    warnings,
  },
  units,
}: {
  card: WeatherCard;
  units: UnitSystem;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const formatPercent = usePercent();
  const id = useId();
  const [day, setDay] = useState(selected);
  const timelineRef = useRef<TimelineHandle>(null);

  return (
    <CardShell labelledBy={`${id}-title`} className="overflow-hidden">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id={`${id}-title`}
            className="text-[17px] leading-6 font-medium tracking-[-0.006em] text-balance wrap-break-word"
          >
            {place ?? t("weather")}
          </h2>
          {time ? (
            <p className="text-[13px] leading-5 text-muted-foreground">
              {localizeTimes(time, locale)}
            </p>
          ) : null}
        </div>
        <UnitSwitch units={units} />
      </header>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex items-center gap-3">
          <WeatherIcon sky={now.sky} className="-ml-1 size-16" />
          <p className="text-[52px] leading-[52px] tracking-[-0.045em]">
            {formatTemperature(now, units)}
          </p>
          <p className="ml-1 max-w-40 text-[15px] leading-5 text-pretty text-body">
            {condition}
          </p>
        </div>
        <dl className="flex gap-x-5 text-[13px] leading-5">
          {[
            [t("weatherRain"), formatPercent(now.rain)],
            ...(humidity === undefined
              ? []
              : [[t("weatherHumidity"), formatPercent(humidity)]]),
            [t("weatherWind"), formatWind(now, units)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {hours.length ? (
        <Timeline
          ref={timelineRef}
          days={days}
          hours={hours}
          initialDay={selected}
          onDayChange={setDay}
          units={units}
        />
      ) : null}

      <Days
        days={days}
        units={units}
        selected={hours.length ? day : undefined}
        onSelect={(next) => {
          setDay(next);
          timelineRef.current?.show(next);
        }}
      />

      {warnings.length ? (
        <div className="mt-4 space-y-2">
          {warnings.map((warning) => (
            <Warning key={`${warning.title} ${warning.area}`} {...warning} />
          ))}
        </div>
      ) : null}

      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}

function usePercent() {
  const format = useFormatter();
  return (value: number) => format.number(value / 100, { style: "percent" });
}

/** Remembered for every weather card from then on. */
function UnitSwitch({ units }: { units: UnitSystem }) {
  const t = useTranslations("Search");

  return (
    <fieldset className="-mr-1.5 flex shrink-0 text-[13px] font-medium">
      <legend className="sr-only">{t("weatherUnits")}</legend>
      {(["metric", "imperial"] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={units === value}
          onClick={() => updateStoredSettings({ units: value })}
          className="h-8 min-w-9 cursor-pointer rounded-full px-2 text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
        >
          {value === "metric" ? "°C" : "°F"}
        </button>
      ))}
    </fieldset>
  );
}

/** A soft curve through the points, one for each hour. */
function curveThrough(points: { x: number; y: number }[]) {
  return points
    .map(({ x, y }, index) => {
      const before = points[index - 1];
      if (!before) return `M${x} ${y}`;
      const middle = (before.x + x) / 2;
      return `C${middle} ${before.y} ${middle} ${y} ${x} ${y}`;
    })
    .join("");
}

function Timeline({
  days,
  hours,
  initialDay,
  onDayChange,
  ref,
  units,
}: {
  days: WeatherDay[];
  hours: Hour[];
  initialDay: number;
  onDayChange: (day: number) => void;
  ref: Ref<TimelineHandle>;
  units: UnitSystem;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const formatPercent = usePercent();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const targetUntil = useRef(0);
  const [pointed, setPointed] = useState<number>();
  const width = hours.length * HOUR_WIDTH;
  const formatHour = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, {
      hour: "numeric",
      timeZone: "UTC",
    });
    return (hour: number) => format.format(Date.UTC(2026, 0, 1, hour));
  }, [locale]);

  const { curve, points } = useMemo(() => {
    const values = hours.map(({ c, f }) => (units === "metric" ? c : f));
    const low = Math.min(...values);
    const range = Math.max(1, Math.max(...values) - low);
    const places = values.map((value, index) => ({
      x: (index + 0.5) * HOUR_WIDTH,
      y: 3 + (1 - (value - low) / range) * (CURVE_HEIGHT - 6),
    }));
    return { points: places, curve: curveThrough(places) };
  }, [hours, units]);

  const positionOf = useCallback(
    (day: number) => {
      const index = hours.findIndex((hour) => hour.day === day);
      return index > 0 ? index * HOUR_WIDTH - SCROLL_MARGIN : 0;
    },
    [hours],
  );

  useLayoutEffect(() => {
    if (scrollerRef.current) {
      scrollerRef.current.scrollLeft = positionOf(initialDay);
    }
  }, [initialDay, positionOf]);

  useImperativeHandle(ref, () => ({
    show(day) {
      const isCalm = window.matchMedia("(prefers-reduced-motion: reduce)");
      targetUntil.current = performance.now() + SCROLL_MS;
      scrollerRef.current?.scrollTo({
        left: positionOf(day),
        behavior: isCalm.matches ? "auto" : "smooth",
      });
    },
  }));

  const handleScroll = () => {
    const scroller = scrollerRef.current;
    // On the way to a chosen day, the days in between do not count.
    if (!scroller || performance.now() < targetUntil.current) return;
    const { clientWidth, scrollLeft, scrollWidth } = scroller;
    const isAtEnd = scrollLeft + clientWidth >= scrollWidth - 2;
    const index = Math.floor((scrollLeft + SCROLL_MARGIN + 1) / HOUR_WIDTH);
    onDayChange((isAtEnd ? hours.at(-1) : hours[index])?.day ?? 0);
  };

  const handlePointer = (event: PointerEvent<HTMLDivElement>) => {
    const { left } = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientX - left) / HOUR_WIDTH);
    setPointed(index >= 0 && index < hours.length ? index : undefined);
  };

  const describe = (hour: Hour) =>
    t("weatherHour", {
      day: days[hour.day]?.name ?? "",
      time: formatHour(hour.hour),
      temperature: formatTemperature(hour, units),
      rain: formatPercent(hour.rain),
      wind: formatWind(hour, units),
    });
  const hour = pointed === undefined ? undefined : hours[pointed];

  return (
    <div className="mt-4">
      <p className="flex h-5 items-center gap-4 text-xs leading-5 text-muted-foreground tabular-nums">
        {hour ? (
          <span className="truncate text-foreground">{describe(hour)}</span>
        ) : (
          <>
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded-full bg-foreground" />
              {t("weatherTemperature")}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2 rounded-[3px] bg-rain" />
              {t("weatherRain")}
            </span>
          </>
        )}
      </p>

      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        className="-mx-5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] key-focus:bg-focus"
      >
        <div
          className="relative mx-5 mt-1 text-xs leading-4 text-muted-foreground tabular-nums"
          style={{ width }}
          onPointerMove={handlePointer}
          onPointerLeave={() => setPointed(undefined)}
        >
          {pointed === undefined ? null : (
            <span
              className="absolute inset-y-0 rounded-lg bg-hover"
              style={{ left: pointed * HOUR_WIDTH, width: HOUR_WIDTH }}
            />
          )}

          <div className="relative h-7">
            {hours.map((item, index) =>
              isLabelled(item, index) ? (
                <WeatherIcon
                  key={`${item.day} ${item.hour}`}
                  sky={item.sky}
                  className="absolute top-0 size-7 -translate-x-1/2"
                  style={{ left: (index + 0.5) * HOUR_WIDTH }}
                />
              ) : null,
            )}
          </div>

          <div className="relative mt-5" style={{ height: CURVE_HEIGHT }}>
            <svg
              aria-hidden="true"
              width={width}
              height={CURVE_HEIGHT}
              className="overflow-visible"
            >
              <path
                d={curve}
                className="fill-none stroke-foreground"
                strokeWidth={2}
                strokeLinecap="round"
              />
            </svg>
            {hours.map((item, index) =>
              isLabelled(item, index) ? (
                <span
                  key={`${item.day} ${item.hour}`}
                  className="absolute -translate-x-1/2 -translate-y-[calc(100%+5px)] pl-1 text-[13px] text-foreground"
                  style={{
                    left: (index + 0.5) * HOUR_WIDTH,
                    top: points[index]?.y,
                  }}
                >
                  {formatTemperature(item, units)}
                </span>
              ) : null,
            )}
          </div>

          <div className="mt-2 flex items-end" style={{ height: RAIN_HEIGHT }}>
            {hours.map((item) => (
              <span
                key={`${item.day} ${item.hour}`}
                className="mx-[3px] w-4 rounded-t-[4px] bg-rain"
                style={{ height: `${item.rain}%` }}
              />
            ))}
          </div>
          <div className="h-px bg-border" />

          <div className="relative h-6">
            {hours.map((item, index) =>
              isLabelled(item, index) ? (
                <span
                  key={`${item.day} ${item.hour}`}
                  className={cn(
                    "absolute top-1.5 -translate-x-1/2 whitespace-nowrap",
                    (item.hour === 0 || !index) &&
                      "font-medium text-foreground",
                  )}
                  style={{ left: (index + 0.5) * HOUR_WIDTH }}
                >
                  {index === 0
                    ? t("weatherNow")
                    : item.hour === 0
                      ? days[item.day]?.name
                      : formatHour(item.hour)}
                </span>
              ) : null,
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The first hour, and every third one unless it is too close to that. */
function isLabelled({ hour }: Hour, index: number) {
  return index === 0 || (hour % LABEL_STEP === 0 && index >= LABEL_STEP - 1);
}

function Days({
  days,
  onSelect,
  selected,
  units,
}: {
  days: WeatherDay[];
  onSelect: (day: number) => void;
  selected?: number;
  units: UnitSystem;
}) {
  const t = useTranslations("Search");

  return (
    <ul
      aria-label={t("weatherDays")}
      // Without `relative`, the hidden texts would widen the page.
      className="relative -mx-5 mt-3 grid auto-cols-[minmax(3.75rem,1fr)] grid-flow-col gap-0.5 overflow-x-auto px-3 [scrollbar-width:none]"
    >
      {days.map(({ condition, high, low, name, sky }, index) => {
        const content = (
          <>
            <span className="text-[13px] leading-5">{name}</span>
            <WeatherIcon sky={sky} className="my-0.5" />
            <span className="sr-only">{condition}</span>
            <span className="flex gap-1.5 text-[13px] leading-5 tabular-nums">
              <span>
                <span className="sr-only">
                  {t("weatherHigh", { value: "" })}
                </span>
                {formatTemperature(high, units)}
              </span>
              <span className="text-muted-foreground">
                <span className="sr-only">
                  {t("weatherLow", { value: "" })}
                </span>
                {formatTemperature(low, units)}
              </span>
            </span>
          </>
        );
        const className =
          "flex w-full flex-col items-center rounded-2xl px-1 py-2";

        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: The same weekday comes twice, a week apart.
          <li key={index} title={condition}>
            {selected === undefined ? (
              <div className={className}>{content}</div>
            ) : (
              <button
                type="button"
                aria-pressed={index === selected}
                onClick={() => onSelect(index)}
                className={cn(
                  className,
                  "cursor-pointer transition-colors hover:bg-hover aria-pressed:bg-accent",
                )}
              >
                {content}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Warning({
  area,
  source,
  text,
  title,
}: WeatherCard["warnings"][number]) {
  return (
    <details className="group rounded-2xl bg-destructive/10 text-sm leading-5">
      <summary className="flex cursor-pointer list-none items-start gap-2.5 rounded-2xl px-3.5 py-3 key-focus:bg-focus [&::-webkit-details-marker]:hidden">
        <TriangleAlert
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-destructive"
          strokeWidth={2}
        />
        <span className="min-w-0 flex-1 text-pretty">
          <span className="font-medium">{title}</span>
          {area ? <span className="text-body"> · {area}</span> : null}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180"
          strokeWidth={1.75}
        />
      </summary>
      <div className="space-y-1.5 pr-3.5 pb-3.5 pl-10">
        {text ? <p className="text-pretty text-body">{text}</p> : null}
        {source ? (
          <p className="text-xs leading-4 text-pretty text-muted-foreground">
            {source}
          </p>
        ) : null}
      </div>
    </details>
  );
}
