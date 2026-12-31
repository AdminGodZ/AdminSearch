"use client";

import { ChevronDown, Plane } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  useAsOf,
} from "@/features/search/components/cards/card-shell";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type {
  FlightCard,
  FlightLeg,
  FlightStop,
} from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Whether the card has several flights, not the legs of one. */
function hasNumbers({ legs, title }: FlightCard) {
  return legs.some(({ number }) => number && !title.includes(number));
}

/** The leg that is on its way or comes next. */
function currentLeg(card: FlightCard) {
  const { legs } = card;
  if (hasNumbers(card)) return -1;
  const index = legs.findIndex(
    ({ details }) => details && details.progress < 1,
  );
  return index < 0 ? legs.length - 1 : index;
}

/** How a flight is doing with all its legs, or the flights of a route. */
export function FlightCardPanel({ card }: { card: FlightCard }) {
  const t = useTranslations("Search");
  const id = useId();
  const { day, legs, subtitle, title } = card;
  const [open, setOpen] = useState(() => currentLeg(card));
  const [only] = legs;
  const shown =
    legs[open]?.details ?? legs.find(({ details }) => details)?.details;

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} notes={[subtitle, day]}>
        {legs.length === 1 && only ? <Status leg={only} /> : null}
      </CardHeader>

      <ul className="-mx-2 mt-3 space-y-2">
        {legs.map((leg, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: The legs of a card never change.
            key={index}
            className="rounded-2xl bg-raised"
          >
            {legs.length > 1 || !leg.details ? (
              <LegLine
                leg={leg}
                hasNumber={hasNumbers(card)}
                isOpen={open === index}
                onToggle={() => setOpen(open === index ? -1 : index)}
              />
            ) : null}
            {leg.details && open === index ? (
              <LegDetails
                details={leg.details}
                isLate={leg.isLate}
                className={legs.length > 1 ? "pt-2.5" : "pt-4"}
              />
            ) : null}
          </li>
        ))}
      </ul>

      <CardFooter
        notes={[
          useAsOf(shown?.asOf),
          t("flightLocalTimes"),
          shown?.source,
          t("cardsBy"),
        ]}
      />
    </CardShell>
  );
}

function Status({ leg: { isLate, status } }: { leg: FlightLeg }) {
  return status ? (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 text-[13px] leading-5 font-medium",
        isLate ? "bg-fall/12 text-fall" : "bg-rise/12 text-rise",
      )}
    >
      {status}
    </span>
  ) : null;
}

function LegLine({
  hasNumber,
  isOpen,
  leg,
  onToggle,
}: {
  hasNumber: boolean;
  isOpen: boolean;
  leg: FlightLeg;
  onToggle: () => void;
}) {
  const locale = useLocale();
  const content: ReactNode = (
    <>
      <span className="shrink-0 font-medium tabular-nums sm:w-[4.25rem]">
        {leg.time ? localizeTimes(leg.time, locale) : null}
      </span>
      <span className="min-w-0 flex-1 truncate">
        {hasNumber ? <span className="font-medium">{leg.number} </span> : null}
        {leg.to} <span className="text-muted-foreground">{leg.code}</span>
      </span>
      <Status leg={leg} />
    </>
  );

  return leg.details ? (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={onToggle}
      className="flex w-full cursor-pointer items-center gap-2 rounded-2xl px-4 py-2.5 text-left text-sm leading-5 transition-colors hover:bg-hover"
    >
      {content}
      <ChevronDown
        aria-hidden="true"
        strokeWidth={1.75}
        className={cn(
          "size-4.5 shrink-0 text-muted-foreground transition-transform",
          isOpen && "rotate-180",
        )}
      />
    </button>
  ) : (
    <p className="flex items-center gap-2 px-4 py-2.5 text-sm leading-5">
      {content}
    </p>
  );
}

function LegDetails({
  className,
  details: { duration, note, progress, stops },
  isLate,
}: {
  className: string;
  details: NonNullable<FlightLeg["details"]>;
  isLate?: true;
}) {
  const t = useTranslations("Search");
  const [from, to] = stops;
  const share = `${progress * 100}%`;
  const color = isLate ? "bg-fall" : "bg-rise";

  return (
    <div className={cn("px-4 pb-4", className)}>
      {note ? (
        <p className="mb-3 text-[13px] leading-5 text-pretty text-muted-foreground">
          {note}
        </p>
      ) : null}

      <div className="flex items-center gap-3">
        <span className="text-[26px] leading-8 font-medium tracking-[-0.02em]">
          {from.code}
        </span>
        <span className="relative h-8 min-w-0 flex-1">
          {duration ? (
            <span className="absolute inset-x-0 -top-1 truncate text-center text-xs leading-4 text-muted-foreground">
              {duration}
            </span>
          ) : null}
          <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-muted-foreground/30" />
          <span
            className={cn(
              "absolute top-1/2 left-0 h-0.5 -translate-y-1/2 rounded-full",
              color,
            )}
            style={{ width: share }}
          />
          <span
            className="absolute top-1/2 bg-raised px-1"
            style={{ left: share, translate: `-${share} -50%` }}
          >
            <Plane
              aria-hidden="true"
              strokeWidth={0}
              className={cn(
                "size-5 rotate-45",
                isLate ? "fill-fall" : "fill-rise",
              )}
            />
          </span>
          <span className="sr-only">
            {t("flightProgress", { share: progress })}
          </span>
        </span>
        <span className="text-[26px] leading-8 font-medium tracking-[-0.02em]">
          {to.code}
        </span>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-4">
        <Stop stop={from} />
        <Stop stop={to} className="text-right" />
      </div>
    </div>
  );
}

function Stop({ className, stop }: { className?: string; stop: FlightStop }) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const { city, date, gate, isLate, label, oldDate, oldTime, terminal, time } =
    stop;
  const place = [
    terminal && t("flightTerminal", { terminal }),
    gate && t("flightGate", { gate }),
  ].filter(Boolean);

  return (
    // The lines of both airports stay next to each other.
    <div
      className={cn(
        "row-span-5 grid min-w-0 grid-rows-subgrid text-[13px] leading-5",
        className,
      )}
    >
      <p className="truncate font-medium" title={city}>
        {city}
      </p>
      <p className="text-muted-foreground">
        <span className={cn(oldDate && "text-fall")}>{date}</span>
        {oldDate ? (
          <>
            {" "}
            <del className="whitespace-nowrap">{oldDate}</del>
          </>
        ) : null}
      </p>
      <p className="mt-2 text-muted-foreground">{label}</p>
      <p className="tabular-nums">
        <span
          className={cn(
            "text-[22px] leading-7 font-medium tracking-[-0.02em]",
            isLate && "text-fall",
          )}
        >
          {time ? localizeTimes(time, locale) : "–"}
        </span>
        {oldTime && oldTime !== time ? (
          <>
            {" "}
            <del className="whitespace-nowrap text-muted-foreground">
              {localizeTimes(oldTime, locale)}
            </del>
          </>
        ) : null}
      </p>
      <p className="mt-1 text-pretty">{place.join(" · ")}</p>
    </div>
  );
}
