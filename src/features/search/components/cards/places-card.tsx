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
import {
  OfferButton,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { getMapUrl } from "@/features/search/lib/map-link";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { PlaceItem, PlacesCard } from "@/features/search/types";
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
      <Star
        aria-hidden="true"
        className="mr-1 ml-0.5 inline size-3 fill-brand align-[-0.05em] text-brand"
      />
      <span className="sr-only">{t("infoBoxReviews", { count })}</span>
      <span aria-hidden="true">({count})</span>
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
  navigation,
  place,
  showThumbnails,
  ...options
}: Options & { place: PlaceItem }) {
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
  const map = position && (
    <a
      key="map"
      href={getMapUrl(position)}
      {...(options.openInNewTab
        ? { target: "_blank", rel: "noreferrer noopener" }
        : {})}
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
      {picture && showThumbnails ? (
        <Image
          src={picture}
          alt=""
          width={80}
          height={80}
          unoptimized
          className="size-20 shrink-0 rounded-xl object-cover"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-[15px] leading-[1.375rem] font-medium text-pretty wrap-break-word">
            <QueryLink
              {...navigation}
              query={query}
              className="after:absolute after:inset-0"
            >
              {name}
            </QueryLink>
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
        {links.length ? (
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
  map: NonNullable<PlacesCard["map"]>;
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
      className="group relative -mx-2 mt-3 block w-[calc(100%+1rem)] cursor-pointer"
    >
      {picture}
      <span
        aria-hidden="true"
        className="absolute top-2 right-2 grid size-8 place-items-center rounded-lg bg-popover text-foreground shadow-raised transition-colors group-hover:bg-accent"
      >
        {isOpen ? (
          <Minimize2 className="size-4" strokeWidth={1.75} />
        ) : (
          <Maximize2 className="size-4" strokeWidth={1.75} />
        )}
      </span>
    </button>
  ) : (
    <div className="-mx-2 mt-3">{picture}</div>
  );
}

/** Restaurants, shops, hotels or sights that fit the search. */
export function PlacesCardPanel({
  card: { map, notes, places, title },
  ...options
}: Options & { card: PlacesCard }) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} notes={notes} />
      {map && options.showThumbnails ? <PlacesMap map={map} /> : null}
      <ul className="-mx-2 mt-3 rounded-2xl bg-raised p-1.5">
        {(isOpen ? places : places.slice(0, FIRST_PLACES)).map(
          (place, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: A chain has the same name everywhere.
            <PlaceRow key={index} place={place} {...options} />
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
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
