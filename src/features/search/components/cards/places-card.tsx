"use client";

import { Maximize2, Minimize2, Star } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, type ReactNode, useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import { ListTabs } from "@/features/search/components/cards/list-tabs";
import {
  external,
  hrefOf,
  OfferButton,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { getMapUrl } from "@/features/search/lib/map-link";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { PlaceItem, PlaceList, PlacesCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

const FIRST_PLACES = 5;

type Options = SiteOptions & {
  navigation: SuggestionNavigation;
  showThumbnails: boolean;
};

// Lies above the link that covers the whole row.
const linkClassName =
  "relative text-link decoration-1 underline-offset-3 hover:underline";

/** Texts in one line, with a dot between them. */
function Line({
  className,
  parts,
}: {
  className?: string;
  parts: ReactNode[];
}) {
  const shown = parts.filter(Boolean);

  return shown.length ? (
    <p
      className={cn(
        "text-[13px] leading-5 text-pretty text-muted-foreground",
        className,
      )}
    >
      {shown.map((part, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: The parts of a place never change.
        <Fragment key={index}>
          {index ? "\u00a0· " : null}
          {part}
        </Fragment>
      ))}
    </p>
  ) : null;
}

function Rating({ count, value }: NonNullable<PlaceItem["rating"]>) {
  const t = useTranslations("Search");

  return (
    <span className="whitespace-nowrap">
      <span className="font-medium text-foreground tabular-nums">{value}</span>
      {/* "8.4/10" says how good that is without a star. */}
      {value.includes("/") ? (
        " "
      ) : (
        <Star
          aria-hidden="true"
          className="mr-1 ml-0.5 inline size-3 fill-foreground align-[-0.05em] text-foreground"
        />
      )}
      {count ? (
        <>
          <span className="sr-only">{t("placesReviews", { count })}</span>
          <span aria-hidden="true">({count})</span>
        </>
      ) : null}
    </span>
  );
}

function Status({ isOpen, text }: NonNullable<PlaceItem["status"]>) {
  const [state, ...rest] = text.split(" · ");

  return (
    <>
      <span
        className={
          isOpen === undefined ? undefined : isOpen ? "text-rise" : "text-fall"
        }
      >
        {state}
      </span>
      {rest.map((part) => `\u00a0· ${part}`)}
    </>
  );
}

function PlaceRow({
  isFromSite,
  navigation,
  place,
  showThumbnails,
  ...options
}: Options & {
  /** Whether the list is from another site, which has more about the place. */
  isFromSite: boolean;
  place: PlaceItem;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const {
    about,
    address,
    deal,
    links,
    name,
    notes,
    phone,
    picture,
    position,
    price,
    quote,
    query,
    rating,
    status,
  } = place;
  const [isMissing, setIsMissing] = useState(false);
  const page = isFromSite ? links[0]?.page : undefined;
  const map = position && (
    <a
      key="map"
      href={getMapUrl(position)}
      {...external(options.openInNewTab)}
      aria-label={
        address
          ? `${address}, ${t("placesOnMap")}`
          : `${t("placesOnMap")}: ${name}`
      }
      className={linkClassName}
    >
      {address ?? t("placesOnMap")}
    </a>
  );

  return (
    <li className="relative flex gap-3.5 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-hover">
      {picture && showThumbnails && !isMissing ? (
        <Image
          src={picture}
          alt=""
          width={80}
          height={80}
          unoptimized
          onError={() => setIsMissing(true)}
          className="size-20 shrink-0 rounded-xl object-cover"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-[15px] leading-[1.375rem] font-medium text-pretty wrap-break-word">
            {page ? (
              <a
                href={hrefOf(page)}
                {...external(options.openInNewTab)}
                className="after:absolute after:inset-0"
              >
                {name}
              </a>
            ) : (
              <QueryLink
                {...navigation}
                query={query}
                className="after:absolute after:inset-0"
              >
                {name}
              </QueryLink>
            )}
          </h3>
          {price ? (
            <p className="shrink-0 text-[15px] leading-[1.375rem] font-medium tabular-nums">
              {price}
            </p>
          ) : null}
        </div>
        <Line
          parts={[
            rating && <Rating key="rating" {...rating} />,
            ...notes.map((note) =>
              // "Fr. 30–70" stays on one line.
              /\d/u.test(note) ? (
                <span key={note} className="whitespace-nowrap">
                  {note}
                </span>
              ) : (
                note
              ),
            ),
            !address && map,
          ]}
        />
        <Line
          parts={[
            address && (map ?? address),
            phone && (
              <a
                key="phone"
                href={`tel:${phone.number}`}
                className={cn(linkClassName, "whitespace-nowrap")}
              >
                {phone.text}
              </a>
            ),
          ]}
        />
        <Line
          parts={[
            status && (
              <Status
                key="status"
                {...status}
                text={localizeTimes(status.text, locale)}
              />
            ),
          ]}
        />
        <Line
          className="line-clamp-2"
          parts={[about, quote && <q key="quote">{quote}</q>]}
        />
        <Line className="text-rise" parts={[deal]} />
        {links.length && !page ? (
          <ul className="relative mt-2 flex w-fit flex-wrap gap-1.5">
            {links.map((link) => (
              <li key={link.page.site}>
                <OfferButton {...options} offers={[link]} label={name}>
                  {link.page.site}
                </OfferButton>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

/** Where all the places are. A tall map shows its middle until it is opened. */
function PlacesMap({
  map: { data, height, width },
}: {
  map: NonNullable<PlaceList["map"]>;
}) {
  const t = useTranslations("Search");
  const [isOpen, setIsOpen] = useState(false);
  const isTall = height > width / 2;
  const picture = (
    <Image
      src={data}
      width={width}
      height={height}
      alt={t("placesMap")}
      unoptimized
      className={cn(
        "w-full rounded-2xl object-cover dark:brightness-90",
        isTall ? !isOpen && "h-48" : "h-36 sm:h-40",
      )}
    />
  );

  return isTall ? (
    <button
      type="button"
      aria-expanded={isOpen}
      aria-label={t(isOpen ? "placesMapClose" : "placesMapOpen")}
      onClick={() => setIsOpen(!isOpen)}
      className="group relative -mx-2 mb-3 block w-[calc(100%+1rem)] cursor-pointer"
    >
      {picture}
      <span
        aria-hidden="true"
        className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-popover text-foreground shadow-raised transition-colors group-hover:bg-accent"
      >
        {isOpen ? (
          <Minimize2 className="size-4" strokeWidth={1.75} />
        ) : (
          <Maximize2 className="size-4" strokeWidth={1.75} />
        )}
      </span>
    </button>
  ) : (
    <div className="-mx-2 mb-3">{picture}</div>
  );
}

function Places({
  list: { map, places, source },
  ...options
}: Options & { list: PlaceList }) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      {map && options.showThumbnails ? <PlacesMap map={map} /> : null}
      <ul className="-mx-2 rounded-2xl bg-raised p-1.5">
        {(isOpen ? places : places.slice(0, FIRST_PLACES)).map(
          (place, index) => (
            <PlaceRow
              // biome-ignore lint/suspicious/noArrayIndexKey: A chain has the same name everywhere.
              key={index}
              place={place}
              isFromSite={!!source}
              {...options}
            />
          ),
        )}
      </ul>
      {places.length > FIRST_PLACES ? (
        <ShowAllButton
          count={places.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
        />
      ) : null}
    </>
  );
}

/** Restaurants, shops, hotels or sights that fit the search. */
export function PlacesCardPanel({
  card: { lists, notes, title },
  ...options
}: Options & { card: PlacesCard }) {
  const t = useTranslations("Search");
  const id = useId();

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} notes={notes} />
      <ListTabs
        tabs={lists.map((list) => ({
          source: list.source,
          title: list.title,
          content: <Places list={list} {...options} />,
        }))}
        {...options}
      />
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
