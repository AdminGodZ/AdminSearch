"use client";

import { ChevronDown, Star } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { OfferList } from "@/features/search/components/cards/site-offers";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import {
  getFaviconUrl,
  hostOf,
} from "@/features/search/components/result-source";
import { SiteFavicon } from "@/features/search/components/site-favicon";
import type { InfoBox, InfoBoxText, SitePage } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Facts that a narrow screen shows before the box is opened. */
const FIRST_FACTS = 3;
/** Characters of the description that fit there. */
const FIRST_TEXT = 130;
/** The other services open on request. */
const FIRST_SERVICES = 3;
const THUMBNAIL_WIDTH = 112;
const THUMBNAIL_HEIGHT = 144;
/** Anything smaller would look blurred across the whole box. */
const WIDE_PICTURE = 300;

const linkClassName =
  "text-link decoration-1 underline-offset-3 hover:underline";

type InfoBoxPanelProps = SuggestionNavigation & {
  box: InfoBox;
  className?: string;
  faviconResolver: string;
  openInNewTab: boolean;
  showFavicons: boolean;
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
    description,
    facts,
    profiles,
    rating,
    scores,
    services,
    source,
    subtitle,
    title,
  } = box;
  const picture = showPicture ? box.picture : undefined;
  const isWide = Boolean(picture && picture.width >= WIDE_PICTURE);
  const hasMore =
    facts.length > FIRST_FACTS ||
    profiles.length > 0 ||
    services.length > 0 ||
    (description?.length ?? 0) > FIRST_TEXT;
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
                className="size-3.5 fill-brand text-brand"
              />
              {t("infoBoxReviews", { count: rating.count })}
            </p>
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
        {scores.length ? (
          <ul className="flex flex-wrap gap-1.5 text-[13px] leading-8">
            {scores.map(({ page, value }) => (
              <li key={page.site}>
                <Score page={page} value={value} external={external} />
              </li>
            ))}
          </ul>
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
            {facts.map(({ label, value }, index) => (
              <div
                key={label}
                className={cn(
                  "grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-x-4",
                  !isOpen && index >= FIRST_FACTS && "max-xl:hidden",
                )}
              >
                <dt className="text-muted-foreground wrap-break-word hyphens-auto">
                  {label}
                </dt>
                <dd className="text-foreground wrap-break-word">
                  {value.map((part, position) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: The parts of a fact never change.
                    <Part key={position} part={part} navigation={navigation} />
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        {services.length ? (
          <div className={cn(!isOpen && "max-xl:hidden")}>
            <h3 className="text-muted-foreground">{t("watch")}</h3>
            <OfferList
              label={t("watch")}
              offers={services}
              first={FIRST_SERVICES}
              faviconResolver={faviconResolver}
              openInNewTab={openInNewTab}
              showFavicons={showFavicons}
              className="-mx-2.5 mt-1"
            />
          </div>
        ) : null}

        {profiles.length ? (
          <ul
            aria-label={t("infoBoxProfiles")}
            className={cn(
              "-mx-1.5 flex flex-wrap gap-x-1",
              !isOpen && "max-xl:hidden",
            )}
          >
            {profiles.map((page) =>
              page.url ? (
                <li key={page.site}>
                  <a
                    href={page.openUrl ?? page.url}
                    {...external}
                    className="flex h-10 items-center gap-2 rounded-xl px-1.5 text-[13px] text-foreground transition-colors hover:bg-hover"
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
      className="size-full rounded-2xl bg-white object-contain"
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
    "relative inline-flex h-5 items-center rounded-md bg-accent px-1.5 align-[0.08em] text-[11px] leading-5 text-muted-foreground";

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

function Part({
  navigation,
  part: { phone, query, text },
}: {
  navigation: SuggestionNavigation;
  part: InfoBoxText;
}) {
  if (query) {
    return (
      <QueryLink {...navigation} query={query} className={linkClassName}>
        {text}
      </QueryLink>
    );
  }

  return phone ? (
    <a href={`tel:${phone}`} className={linkClassName}>
      {text}
    </a>
  ) : (
    text
  );
}
