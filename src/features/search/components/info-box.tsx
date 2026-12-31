"use client";

import { ChevronDown, Star } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { BusyTimesChart } from "@/features/search/components/busy-times";
import type { SiteOptions } from "@/features/search/components/cards/site-offers";
import { InfoBoxPictures } from "@/features/search/components/info-box-lists";
import { InfoBoxOffers } from "@/features/search/components/info-box-offers";
import {
  PlaceLinks,
  PlacePosts,
  PlaceQuotes,
  PlaceWords,
} from "@/features/search/components/info-box-place";
import { OpeningHours } from "@/features/search/components/opening-hours";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import {
  getFaviconUrl,
  hostOf,
} from "@/features/search/components/result-source";
import { SiteFavicon } from "@/features/search/components/site-favicon";
import { getMapSearchUrl } from "@/features/search/lib/map-link";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type {
  InfoBox,
  InfoBoxFact,
  InfoBoxText,
  SitePage,
} from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Facts that a narrow screen shows before the box is opened. */
const FIRST_FACTS = 3;
/** Characters of the description that fit there. */
const FIRST_TEXT = 130;
const THUMBNAIL_WIDTH = 112;
const THUMBNAIL_HEIGHT = 144;
/** Anything smaller would look blurred across the whole box. */
const WIDE_PICTURE = 300;

const linkClassName =
  "text-link decoration-1 underline-offset-3 hover:underline";

type InfoBoxPanelProps = SuggestionNavigation &
  SiteOptions & {
    box: InfoBox;
    className?: string;
    showPicture: boolean;
  };

/** What Google knows about the subject of the search. */
export function InfoBoxPanel({
  box,
  className,
  faviconResolver,
  openInNewTab,
  showFavicons,
  showPicture,
  ...navigation
}: InfoBoxPanelProps) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const {
    busy,
    description,
    facts,
    links,
    lists,
    notice,
    offers,
    posts,
    profiles,
    quotes,
    rating,
    scores,
    source,
    subtitle,
    title,
    words,
  } = box;
  const siteOptions = { faviconResolver, openInNewTab, showFavicons };
  const picture = showPicture ? box.picture : undefined;
  const isWide = Boolean(picture && picture.width >= WIDE_PICTURE);
  const hasMore =
    facts.length > FIRST_FACTS ||
    [lists, offers, posts, profiles, quotes].some(({ length }) => length > 0) ||
    busy !== undefined ||
    words !== undefined ||
    (description?.length ?? 0) > FIRST_TEXT;
  /** What a narrow screen shows once the box is open. */
  const more = isOpen ? undefined : "max-xl:hidden";
  const external = openInNewTab
    ? { target: "_blank", rel: "noreferrer noopener" }
    : {};

  return (
    <section
      aria-labelledby={`${id}-title`}
      className={cn("rounded-3xl bg-muted", className)}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto]">
        <header
          className={cn(
            "space-y-1 pt-4 pr-5 pl-5",
            isWide && "xl:col-span-2 xl:row-start-2 xl:pt-3",
          )}
        >
          <h2
            id={`${id}-title`}
            className="text-[22px] leading-7 font-medium tracking-[-0.011em] text-balance wrap-break-word"
          >
            {title}
          </h2>
          {subtitle ? (
            <p className="text-sm leading-5 text-pretty text-muted-foreground">
              {subtitle}
            </p>
          ) : null}
          {rating ? (
            <p className="flex items-center gap-1 text-sm leading-5 text-muted-foreground">
              <span className="font-medium text-foreground">
                {rating.value}
              </span>
              <Star
                aria-hidden="true"
                className="size-3.5 fill-foreground text-foreground"
              />
              {t("infoBoxReviews", { count: rating.count })}
            </p>
          ) : null}
          {notice ? (
            <p className="text-sm leading-5 font-medium text-fall">{notice}</p>
          ) : null}
        </header>

        {picture ? (
          <Picture
            picture={picture}
            isWide={isWide}
            title={title}
            external={external}
          />
        ) : null}
      </div>

      <div
        id={`${id}-more`}
        className="space-y-4 px-5 pt-4 pb-4 text-sm leading-[1.55] text-body xl:pb-5"
      >
        {links.length || scores.length ? (
          <div className="flex flex-wrap gap-1.5">
            <PlaceLinks links={links} title={title} {...siteOptions} />
            {scores.length ? (
              <ul className="contents text-[13px] leading-8">
                {scores.map(({ page, value }) => (
                  <li key={page.site}>
                    <Score page={page} value={value} external={external} />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {description ? (
          <p
            className={cn(
              "text-pretty wrap-break-word",
              !isOpen && "max-xl:line-clamp-3",
            )}
          >
            {description}
            {source ? (
              <>
                {" "}
                <Source page={source} external={external} />
              </>
            ) : null}
          </p>
        ) : null}

        {facts.length ? (
          <dl className="space-y-2">
            {facts.map((fact, index) => (
              <Fact
                key={fact.label}
                fact={fact}
                external={external}
                navigation={navigation}
                className={cn(
                  !isOpen && index >= FIRST_FACTS && "max-xl:hidden",
                )}
              />
            ))}
          </dl>
        ) : null}

        {offers.map((group) => (
          <InfoBoxOffers
            key={group.title}
            group={group}
            {...siteOptions}
            className={more}
          />
        ))}

        {busy ? <BusyTimesChart busy={busy} className={more} /> : null}

        {words ? <PlaceWords words={words} className={more} /> : null}

        {quotes.length ? (
          <PlaceQuotes quotes={quotes} className={more} />
        ) : null}

        {lists.map((list) => (
          <InfoBoxPictures
            key={list.title}
            list={list}
            navigation={navigation}
            showThumbnails={showPicture}
            className={more}
          />
        ))}

        {posts.length ? (
          <PlacePosts
            posts={posts}
            openInNewTab={openInNewTab}
            className={more}
          />
        ) : null}

        {profiles.length ? (
          <ul
            aria-label={t("infoBoxProfiles")}
            className={cn("-mx-1.5 flex flex-wrap gap-x-1", more)}
          >
            {profiles.map((page) =>
              page.url ? (
                <li key={page.site}>
                  <a
                    href={page.openUrl ?? page.url}
                    {...external}
                    className="flex h-10 items-center gap-2 rounded-full px-1.5 text-[13px] text-foreground transition-colors hover:bg-hover"
                  >
                    {showFavicons ? (
                      <SiteFavicon
                        src={getFaviconUrl(hostOf(page.url), faviconResolver)}
                      />
                    ) : null}
                    {page.site}
                  </a>
                </li>
              ) : null,
            )}
          </ul>
        ) : null}

        <footer className="flex min-h-5 items-center justify-between gap-4 text-xs leading-4 text-muted-foreground max-xl:-mt-1 max-xl:-mb-2">
          {hasMore ? (
            <Button
              type="button"
              variant="ghost"
              className="-ml-3 gap-1.5 px-3 text-foreground xl:hidden"
              aria-expanded={isOpen}
              aria-controls={`${id}-more`}
              onClick={() => setIsOpen(!isOpen)}
            >
              {t(isOpen ? "showLess" : "showMore")}
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "size-4 text-muted-foreground transition-transform duration-200",
                  isOpen && "rotate-180",
                )}
                strokeWidth={1.75}
              />
            </Button>
          ) : null}
          <p className="max-xl:ml-auto max-xl:text-right">{t("infoBoxBy")}</p>
        </footer>
      </div>
    </section>
  );
}

type External = { target?: string; rel?: string };

function Picture({
  external,
  isWide,
  picture: { data, height, url, width },
  title,
}: {
  external: External;
  isWide: boolean;
  picture: NonNullable<InfoBox["picture"]>;
  title: string;
}) {
  const t = useTranslations("Search");
  const scale = Math.min(1, THUMBNAIL_WIDTH / width, THUMBNAIL_HEIGHT / height);
  const image = (
    <Image
      src={data}
      alt={title}
      width={width}
      height={height}
      unoptimized
      loading="eager"
      // Logos are drawn for a white page.
      className={cn(
        "size-full rounded-2xl bg-white",
        data.startsWith("/") ? "object-cover" : "object-contain",
      )}
    />
  );
  const className = cn(
    "block w-(--thumbnail)",
    isWide ? "mt-4 mr-4 xl:m-2 xl:mb-0 xl:w-auto" : "mt-4 mr-4",
  );
  const style = {
    "--thumbnail": `${Math.round(width * scale)}px`,
    aspectRatio: `${width} / ${height}`,
  } as React.CSSProperties;

  return (
    <div className={cn(isWide && "xl:col-span-2 xl:row-start-1")}>
      {url ? (
        <a
          href={url}
          {...external}
          title={t("infoBoxPicture", { host: hostOf(url) })}
          className={className}
          style={style}
        >
          {image}
        </a>
      ) : (
        <div className={className} style={style}>
          {image}
        </div>
      )}
    </div>
  );
}

/** What another site thinks of a film, for example "8.7/10" on IMDb. */
function Score({
  external,
  page,
  value,
}: {
  external: External;
  page: SitePage;
  value: string;
}) {
  const className = "block rounded-lg bg-raised px-2.5";
  const content = (
    <>
      <span className="font-medium text-foreground tabular-nums">{value}</span>{" "}
      <span className="text-muted-foreground">{page.site}</span>
    </>
  );

  return page.openUrl || page.url ? (
    <a
      href={page.openUrl ?? page.url}
      {...external}
      className={cn(className, "transition-colors hover:bg-accent")}
    >
      {content}
    </a>
  ) : (
    <span className={className}>{content}</span>
  );
}

/** The site that wrote the description, right behind it. */
function Source({ external, page }: { external: External; page: SitePage }) {
  const className =
    "relative inline-flex h-5 items-center rounded-full bg-accent px-1.5 align-[0.08em] text-[11px] leading-5 text-muted-foreground";

  return page.url ? (
    <a
      href={page.openUrl ?? page.url}
      {...external}
      className={cn(
        className,
        "transition-colors before:absolute before:-inset-x-0.5 before:-inset-y-2 hover:bg-selected hover:text-selected-foreground",
      )}
    >
      {page.site}
    </a>
  ) : (
    <span className={className}>{page.site}</span>
  );
}

/** A line of the box; opening hours open the whole week. */
function Fact({
  className,
  external,
  fact: { days, label, value },
  navigation,
}: {
  className?: string;
  external: External;
  fact: InfoBoxFact;
  navigation: SuggestionNavigation;
}) {
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const parts = value.map((part, index) => (
    <Part
      // biome-ignore lint/suspicious/noArrayIndexKey: The parts of a fact never change.
      key={index}
      external={external}
      part={part}
      navigation={navigation}
    />
  ));

  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-x-4",
        className,
      )}
    >
      <dt className="text-muted-foreground wrap-break-word hyphens-auto">
        {label}
      </dt>
      <dd className="text-foreground wrap-break-word">
        {days ? (
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={id}
            onClick={() => setIsOpen(!isOpen)}
            className="-mx-2 -my-1 flex w-[calc(100%+1rem)] cursor-pointer items-start justify-between gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-hover"
          >
            <span className="min-w-0">{parts}</span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "mt-[3px] size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                isOpen && "rotate-180",
              )}
              strokeWidth={1.75}
            />
          </button>
        ) : (
          parts
        )}
      </dd>
      {days ? (
        <dd id={id} hidden={!isOpen} className="col-span-2 -mx-2 mt-2 mb-1">
          <OpeningHours days={days} label={label} />
        </dd>
      ) : null}
    </div>
  );
}

function Part({
  external,
  navigation,
  part: { isOpen, phone, place, query, text },
}: {
  external: External;
  navigation: SuggestionNavigation;
  part: InfoBoxText;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();

  if (query) {
    return (
      <QueryLink {...navigation} query={query} className={linkClassName}>
        {text}
      </QueryLink>
    );
  }

  if (place) {
    return (
      <a
        href={getMapSearchUrl(place)}
        {...external}
        aria-label={`${text}, ${t("placesOnMap")}`}
        className={linkClassName}
      >
        {text}
      </a>
    );
  }

  if (isOpen !== undefined) {
    return (
      <span className={isOpen ? "text-rise" : "text-fall"}>
        {localizeTimes(text, locale)}
      </span>
    );
  }

  return phone ? (
    <a href={`tel:${phone}`} className={linkClassName}>
      {text}
    </a>
  ) : (
    localizeTimes(text, locale)
  );
}
