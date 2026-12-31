"use client";

import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import {
  OfferButton,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { EventItem, EventsCard } from "@/features/search/types";

const FIRST_EVENTS = 5;

type Options = SiteOptions & {
  navigation: SuggestionNavigation;
  showThumbnails: boolean;
};

function DateTile({ day, month, year }: EventItem) {
  return day && month ? (
    <p className="w-12 shrink-0 self-start rounded-xl bg-muted py-1.5 text-center text-xs leading-4 text-muted-foreground tabular-nums">
      <span className="block text-fall">{month}</span>{" "}
      <span className="block text-lg leading-[1.375rem] font-medium text-foreground">
        {day}
      </span>{" "}
      {year ? <span className="block">{year}</span> : null}
    </p>
  ) : null;
}

function EventRow({
  event,
  navigation,
  showThumbnails,
  ...options
}: Options & { event: EventItem }) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const { notes, picture, price, query, tickets, title } = event;
  const content = (
    <>
      <DateTile {...event} />
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] leading-[1.375rem] font-medium text-pretty wrap-break-word">
            {title}
          </h3>
          {notes.length ? (
            <p className="text-[13px] leading-5 text-pretty text-muted-foreground">
              {localizeTimes(notes.join(" · "), locale)}
            </p>
          ) : null}
        </div>
        {tickets.length ? (
          <div className="flex items-center gap-3 max-sm:mt-2 max-sm:flex-row-reverse max-sm:justify-end">
            {price ? (
              <p className="text-[13px] leading-5 tabular-nums">{price}</p>
            ) : null}
            <OfferButton
              {...options}
              offers={tickets}
              label={t("ticketsLabel", { title })}
            >
              {t("tickets")}
            </OfferButton>
          </div>
        ) : null}
      </div>
      {picture && showThumbnails ? (
        <Image
          src={picture}
          alt=""
          width={64}
          height={64}
          unoptimized
          className="size-16 shrink-0 self-center rounded-xl object-cover"
        />
      ) : null}
    </>
  );
  const className = "flex gap-3.5 px-2.5 py-2.5";

  return (
    <li>
      {query ? (
        <QueryLink
          {...navigation}
          query={query}
          className={`${className} rounded-xl transition-colors hover:bg-hover`}
        >
          {content}
        </QueryLink>
      ) : (
        <div className={className}>{content}</div>
      )}
    </li>
  );
}

/** The dates of a tour, or what is on in a city. */
export function EventsCardPanel({
  card: { events, title },
  ...options
}: Options & { card: EventsCard }) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} />
      <ul className="-mx-2 mt-3 rounded-2xl bg-raised p-1.5">
        {(isOpen ? events : events.slice(0, FIRST_EVENTS)).map(
          (event, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: A tour can stop at a place twice.
            <EventRow key={index} event={event} {...options} />
          ),
        )}
      </ul>
      {events.length > FIRST_EVENTS ? (
        <ShowAllButton
          count={events.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
        />
      ) : null}
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
