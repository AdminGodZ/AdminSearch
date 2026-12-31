"use client";

import {
  Bike,
  Bus,
  Car,
  Footprints,
  type LucideIcon,
  Route,
  TrainFront,
  TramFront,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import type { RouteCard, RouteMeans } from "@/features/search/types";

const icons: Record<RouteMeans, LucideIcon> = {
  drive: Car,
  train: TrainFront,
  bus: Bus,
  transit: TramFront,
  walk: Footprints,
  cycle: Bike,
};

/** How to get from one place to another, and how long that takes. */
export function RouteCardPanel({
  card: { from, map, to, ways },
}: {
  card: RouteCard;
}) {
  const t = useTranslations("Search");
  const id = useId();

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={t("routeTitle", { from, to })} />

      {map ? (
        // biome-ignore lint/performance/noImgElement: The picture is a "data:" address.
        <img
          src={map.data}
          width={map.width}
          height={map.height}
          alt={t("routeMap")}
          className="-mx-2 mt-3 h-36 w-[calc(100%+1rem)] max-w-none rounded-2xl object-cover sm:h-40 dark:brightness-90"
        />
      ) : null}

      <ul className="-mx-2 mt-2 rounded-2xl bg-raised px-4 py-1.5">
        {ways.map(({ distance, duration, means, name, notes }, index) => {
          const Icon = means ? icons[means] : Route;

          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: The ways of a card never change.
            <li key={index} className="flex items-center gap-3.5 py-2">
              <Icon
                aria-hidden="true"
                strokeWidth={1.75}
                className="size-5 shrink-0 text-muted-foreground"
              />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] leading-6 font-medium">{name}</p>
                {notes.length ? (
                  <p className="text-[13px] leading-5 text-pretty text-muted-foreground">
                    {notes.join(" · ")}
                  </p>
                ) : null}
              </div>
              <p className="shrink-0 text-right tabular-nums">
                <span className="block text-[17px] leading-6 font-medium">
                  {duration}
                </span>
                {distance ? (
                  <span className="block text-[13px] leading-5 text-muted-foreground">
                    {distance}
                  </span>
                ) : null}
              </p>
            </li>
          );
        })}
      </ul>

      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
