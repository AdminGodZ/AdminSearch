"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  type KeyboardEvent,
  type PointerEvent,
  useId,
  useMemo,
  useState,
} from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import type { FaresCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

type Calendar = NonNullable<FaresCard["calendar"]>;

/** How much of the calendar the name of a month takes up on a phone. */
const MONTH_SHARE = 0.2;

/** So many days further with one key. */
const KEYS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowDown: -1,
  ArrowRight: 1,
  ArrowUp: 1,
  PageDown: -7,
  PageUp: 7,
  Home: Number.NEGATIVE_INFINITY,
  End: Number.POSITIVE_INFINITY,
};

/** What flights between two places cost, by day and by airline. */
export function FaresCardPanel({
  card: { calendar, dates, from, offers, options, tip, title, to },
}: {
  card: FaresCard;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const trip = dates.join(" – ");

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader
        id={`${id}-title`}
        title={title}
        notes={[
          from && to ? t("routeTitle", { from, to }) : undefined,
          ...options,
          calendar ? undefined : trip,
        ]}
      />

      {calendar ? <FareCalendar calendar={calendar} /> : null}

      {offers.length ? (
        <>
          {calendar && trip ? (
            <h3 className="mt-5 text-[13px] leading-5 text-muted-foreground">
              {trip}
            </h3>
          ) : null}
          <ul
            className={cn(
              "-mx-2 rounded-2xl bg-raised px-4 py-1.5",
              calendar && trip ? "mt-1.5" : "mt-3",
            )}
          >
            {offers.map(({ airline, duration, logo, price, stops }) => (
              <li key={airline} className="flex items-center gap-3 py-2">
                {logo ? (
                  // biome-ignore lint/performance/noImgElement: The picture is a "data:" address.
                  <img
                    src={logo}
                    alt=""
                    width={24}
                    height={24}
                    // Many of them are made for white only.
                    className="size-6 shrink-0 rounded-md bg-white object-contain p-0.5"
                  />
                ) : (
                  <span className="size-6 shrink-0 rounded-md bg-muted" />
                )}
                <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
                  <p className="truncate text-[15px] leading-6 font-medium sm:w-44">
                    {airline}
                  </p>
                  <p className="text-[13px] leading-5 text-muted-foreground tabular-nums">
                    {[stops, duration].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <p className="shrink-0 text-[15px] leading-6 font-medium tabular-nums">
                  {price}
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {tip ? (
        <p className="mt-2.5 text-[13px] leading-5 text-pretty">{tip}</p>
      ) : null}

      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}

/** What a trip costs on each day that it can start. */
function FareCalendar({
  calendar: { days, selected },
}: {
  calendar: Calendar;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const known = days.filter(({ price }) => price > 0);
  const highest = Math.max(...known.map(({ price }) => price));
  const lowest = Math.min(...known.map(({ price }) => price));
  const cheapest = days.findIndex(({ price }) => price === lowest);
  const [chosen, setChosen] = useState(selected ?? Math.max(0, cheapest));
  const [pointed, setPointed] = useState<number>();
  const day = days[pointed ?? chosen];

  const { formatDay, months } = useMemo(() => {
    const date = new Intl.DateTimeFormat(locale, {
      timeZone: "UTC",
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    const month = new Intl.DateTimeFormat(locale, {
      timeZone: "UTC",
      month: "long",
    });
    return {
      formatDay: ({ from, to }: Calendar["days"][number]) =>
        to
          ? // The server and the browser differ in the spaces around the dash.
            date.formatRange(new Date(from), new Date(to)).replace(/\s/g, " ")
          : date.format(new Date(from)),
      months: days.flatMap(({ from }, index) =>
        index === 0 || from.endsWith("-01")
          ? [{ index, label: month.format(new Date(from)) }]
          : [],
      ),
    };
  }, [days, locale]);

  if (!day || !known.length) return null;

  const dayAt = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const index = Math.floor(((event.clientX - left) / width) * days.length);
    return Math.max(0, Math.min(days.length - 1, index));
  };
  const handleKey = (event: KeyboardEvent) => {
    const step = KEYS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    setChosen(Math.max(0, Math.min(days.length - 1, chosen + step)));
  };

  return (
    <div className="mt-3">
      <div className="flex items-end justify-between gap-4">
        <p className="min-w-0 text-[13px] leading-5 text-muted-foreground tabular-nums">
          <span className="block text-[26px] leading-8 font-medium tracking-[-0.02em] text-foreground">
            {day.label || "–"}
          </span>
          {formatDay(day)}
        </p>
        <button
          type="button"
          onClick={() => setChosen(cheapest)}
          className="flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] leading-5 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
        >
          <span className="h-3 w-1.5 rounded-t-[3px] bg-rise" />
          {t("faresCheapest", { price: days[cheapest]?.label ?? "" })}
        </button>
      </div>

      <div
        role="slider"
        tabIndex={0}
        aria-label={t("faresChart")}
        aria-valuemin={0}
        aria-valuemax={days.length - 1}
        aria-valuenow={chosen}
        aria-valuetext={`${formatDay(days[chosen] ?? day)}: ${days[chosen]?.label}`}
        onKeyDown={handleKey}
        onPointerDown={(event) => setChosen(dayAt(event))}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse") setPointed(dayAt(event));
          else setChosen(dayAt(event));
        }}
        onPointerLeave={() => setPointed(undefined)}
        className="mt-2 flex h-24 cursor-pointer touch-pan-y items-stretch rounded-t-lg key-focus:bg-focus"
      >
        {days.map(({ from, price }, index) => (
          <span
            key={from}
            className="flex min-w-0 flex-1 items-end px-[0.5px] sm:px-px"
          >
            <span
              className={cn(
                "w-full rounded-t-[2px] sm:rounded-t-[3px]",
                index === (pointed ?? chosen)
                  ? "bg-primary"
                  : price === lowest
                    ? "bg-rise"
                    : "bg-primary/20",
              )}
              style={{ height: `${(price / highest) * 100}%` }}
            />
          </span>
        ))}
      </div>
      <div
        aria-hidden="true"
        className="relative h-5 text-xs leading-5 whitespace-nowrap text-muted-foreground"
      >
        {months.map(({ index, label }, month) =>
          // A month with a few days only has no room for its name.
          (months[month + 1]?.index ?? days.length) - index >
          days.length * MONTH_SHARE ? (
            <span
              key={index}
              className="absolute top-0.5"
              style={{ left: `${(index / days.length) * 100}%` }}
            >
              {label}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}
