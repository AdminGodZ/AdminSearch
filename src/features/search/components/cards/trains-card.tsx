"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { TrainsCard, TrainTrip } from "@/features/search/types";

const FIRST_TRIPS = 4;

/** The trains of a day from one place to another. */
export function TrainsCardPanel({
  card: { date, facts, title, trips },
}: {
  card: TrainsCard;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} notes={[date]} />

      {facts.length ? (
        <dl className="mt-3 flex flex-wrap gap-x-10 gap-y-2">
          {facts.map(({ label, value }) => (
            <div key={label}>
              <dt className="text-[13px] leading-5 text-muted-foreground">
                {label}
              </dt>
              <dd className="text-[17px] leading-6 font-medium tabular-nums">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <ul className="-mx-2 mt-3 rounded-2xl bg-raised px-4 py-1.5">
        {(isOpen ? trips : trips.slice(0, FIRST_TRIPS)).map((trip, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Two trains can go at the same time.
          <Trip key={index} trip={trip} />
        ))}
      </ul>
      {trips.length > FIRST_TRIPS ? (
        <ShowAllButton
          count={trips.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
        />
      ) : null}

      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}

function Trip({
  trip: { changes, duration, end, later, price, start, tag, trains },
}: {
  trip: TrainTrip;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const way = [
    duration,
    // "0 changes"
    changes && /^0\b/u.test(changes) ? t("trainsDirect") : changes,
    trains,
  ];

  return (
    <li className="flex items-center gap-4 py-2">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-[15px] leading-6 font-medium tabular-nums">
          <span>
            {localizeTimes(start, locale)} – {localizeTimes(end, locale)}
            {later ? (
              <sup className="ml-0.5 text-[11px] font-normal text-muted-foreground">
                {later}
              </sup>
            ) : null}
          </span>
          {tag ? (
            <span className="rounded-md bg-rise/12 px-1.5 text-xs leading-5 text-rise">
              {tag}
            </span>
          ) : null}
        </p>
        <p className="text-[13px] leading-5 text-pretty text-muted-foreground">
          {way.filter(Boolean).join(" · ")}
        </p>
      </div>
      {price ? (
        <p className="shrink-0 text-[15px] leading-6 font-medium tabular-nums">
          {price}
        </p>
      ) : null}
    </li>
  );
}
