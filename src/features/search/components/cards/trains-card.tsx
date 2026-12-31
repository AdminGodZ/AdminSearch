"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import { ListTabs } from "@/features/search/components/cards/list-tabs";
import {
  LinkRow,
  OfferList,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { TrainList, TrainsCard, TrainTrip } from "@/features/search/types";

const FIRST_TRIPS = 4;
const FIRST_OPERATORS = 5;
/** "0 changes", but not "0h 45m" */
const NO_CHANGES = /^0 \p{L}/u;

/** The trains of a day from one place to another. */
export function TrainsCardPanel({
  card: { lists, notes, operators, title },
  faviconResolver,
  openInNewTab,
  showFavicons,
}: SiteOptions & { card: TrainsCard }) {
  const t = useTranslations("Search");
  const id = useId();
  const options = { faviconResolver, openInNewTab, showFavicons };
  const sayDirect = (part: string) =>
    NO_CHANGES.test(part) ? t("trainsDirect") : part;

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} notes={notes} />
      <ListTabs
        tabs={[
          ...lists.map((list) => ({
            source: list.source,
            title: list.title,
            content: <Trains list={list} openInNewTab={openInNewTab} />,
          })),
          ...(operators
            ? [
                {
                  title: operators.title,
                  content: (
                    <OfferList
                      first={FIRST_OPERATORS}
                      label={operators.title ?? title}
                      offers={operators.offers.map((offer) => ({
                        ...offer,
                        terms: offer.terms
                          ?.split(" · ")
                          .map((part) => sayDirect(part))
                          .join(" · "),
                      }))}
                      className="-mx-2 rounded-2xl bg-raised p-1.5"
                      {...options}
                    />
                  ),
                },
              ]
            : []),
        ]}
        {...options}
      />
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}

function Trains({
  list: { facts, trips },
  openInNewTab,
}: {
  list: TrainList;
  openInNewTab: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      {facts.length ? (
        <dl className="mb-3 flex flex-wrap gap-x-10 gap-y-2">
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
      <ul className="-mx-2 rounded-2xl bg-raised p-1.5">
        {(isOpen ? trips : trips.slice(0, FIRST_TRIPS)).map((trip, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Two trains can go at the same time.
          <li key={index}>
            <Trip trip={trip} openInNewTab={openInNewTab} />
          </li>
        ))}
      </ul>
      {trips.length > FIRST_TRIPS ? (
        <ShowAllButton
          count={trips.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
        />
      ) : null}
    </>
  );
}

function Trip({
  openInNewTab,
  trip: { changes, duration, end, later, page, price, start, tag, trains },
}: {
  openInNewTab: boolean;
  trip: TrainTrip;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const way = [
    duration,
    changes && (NO_CHANGES.test(changes) ? t("trainsDirect") : changes),
    trains,
  ];

  const row = (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[15px] leading-6 font-medium tabular-nums">
          <span>
            {localizeTimes(start, locale)} – {localizeTimes(end, locale)}
            {later ? (
              <sup className="ml-0.5 text-[11px] font-normal text-muted-foreground">
                {later}
              </sup>
            ) : null}
          </span>
          {tag ? (
            <span className="rounded-full bg-rise/12 px-1.5 text-xs leading-5 text-rise">
              {tag}
            </span>
          ) : null}
        </span>
        <span className="block text-[13px] leading-5 text-pretty text-muted-foreground">
          {way.filter(Boolean).join(" · ")}
        </span>
      </span>
      {price ? (
        <span className="shrink-0 text-[15px] leading-6 font-medium tabular-nums">
          {price}
        </span>
      ) : null}
    </>
  );

  return (
    <LinkRow page={page} openInNewTab={openInNewTab}>
      {row}
    </LinkRow>
  );
}
