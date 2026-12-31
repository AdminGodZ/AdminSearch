"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import { useStart } from "@/features/search/lib/match-time";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { Earthquake, QuakesCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** The last earthquakes: a strong one with a map, and others. */
export function QuakesCardPanel({
  card: { lead, quakes, source, zone },
}: {
  card: QuakesCard;
}) {
  const t = useTranslations("Search");
  const id = useId();

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={t("quakes")} />

      {lead ? (
        <div className="-mx-2 mt-3 overflow-hidden rounded-2xl bg-raised">
          {lead.map ? (
            // biome-ignore lint/performance/noImgElement: The picture is a "data:" address.
            <img
              src={lead.map.data}
              width={lead.map.width}
              height={lead.map.height}
              alt={t("quakeMap")}
              className="h-36 w-full object-cover sm:h-44 dark:brightness-90"
            />
          ) : null}
          <div className="flex items-center gap-4 px-4 py-3">
            <Magnitude
              value={lead.magnitude}
              className="text-[30px] leading-9 tracking-[-0.03em] text-fall"
            />
            <div className="min-w-0 text-sm leading-5">
              <p className="text-pretty">{lead.place}</p>
              <When quake={lead} />
            </div>
          </div>
        </div>
      ) : null}

      {quakes.length ? (
        <ul className="-mx-2 mt-2 rounded-2xl bg-raised px-4 py-1.5">
          {quakes.map((quake, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: The earthquakes of a card never change.
              key={index}
              className="flex items-center gap-4 py-2"
            >
              <Magnitude
                value={quake.magnitude}
                className="w-9 text-[17px] leading-6"
              />
              <div className="min-w-0 flex-1 text-sm leading-5">
                <p className="text-pretty">{quake.place}</p>
                <When quake={quake} />
              </div>
              {quake.map ? (
                // biome-ignore lint/performance/noImgElement: The picture is a "data:" address.
                <img
                  src={quake.map.data}
                  width={quake.map.width}
                  height={quake.map.height}
                  alt=""
                  className="h-11 w-[4.5rem] shrink-0 rounded-lg object-cover dark:brightness-90"
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <CardFooter notes={[zone, t("quakesDelay"), source, t("cardsBy")]} />
    </CardShell>
  );
}

function Magnitude({ className, value }: { className: string; value: string }) {
  const t = useTranslations("Search");

  return (
    <p className={cn("shrink-0 font-medium tabular-nums", className)}>
      <span className="sr-only">{t("quakeMagnitude", { value })}</span>
      <span aria-hidden="true">{value}</span>
    </p>
  );
}

function When({ quake: { time, when } }: { quake: Earthquake }) {
  const locale = useLocale();
  const start = useStart(time, locale);
  if (!start && !when) return null;

  return (
    <p className={cn("text-[13px] text-muted-foreground", start?.className)}>
      {start
        ? `${start.day}, ${start.time}`
        : localizeTimes(when ?? "", locale)}
    </p>
  );
}
