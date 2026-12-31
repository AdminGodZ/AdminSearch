"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  external,
  hrefOf,
  OfferButton,
  OfferList,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import type { InfoBox, SiteOffer } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** The others open on request. */
const FIRST_PRICES = 3;
/** Characters that fit into the lines shown at first. */
const FIRST_WORDS = 170;

/** Buttons to the website of a place, its menu and the like. */
export function PlaceLinks({
  links,
  title,
  ...options
}: SiteOptions & { links: InfoBox["links"]; title: string }) {
  const byLabel = new Map<string, SiteOffer[]>();
  for (const { label, page } of links) {
    byLabel.set(label, [...(byLabel.get(label) ?? []), { page }]);
  }

  return links.length ? (
    <ul className="contents">
      {[...byLabel].map(([label, offers]) => {
        const [first, ...others] = offers;
        return first ? (
          <li key={label}>
            {others.length ? (
              <OfferButton
                {...options}
                offers={offers}
                label={`${label}: ${title}`}
                className="bg-raised"
              >
                {label}
              </OfferButton>
            ) : hrefOf(first.page) ? (
              <Button
                asChild
                className="h-8 rounded-lg bg-raised px-3 text-[13px]"
              >
                <a
                  href={hrefOf(first.page)}
                  {...external(options.openInNewTab)}
                  aria-label={
                    first.page.site === label
                      ? `${label}: ${title}`
                      : `${label}: ${first.page.site}`
                  }
                >
                  {label}
                </a>
              </Button>
            ) : null}
          </li>
        ) : null;
      })}
    </ul>
  ) : null;
}

/** What a ticket or a night costs on other sites. */
export function PlacePrices({
  prices: { notes, offers, title },
  className,
  ...options
}: SiteOptions & { prices: InfoBox["prices"][number]; className?: string }) {
  return (
    <div className={className}>
      <h3 className="text-muted-foreground">
        {title}
        {notes.length ? ` · ${notes.join(" – ")}` : null}
      </h3>
      <OfferList
        {...options}
        label={title}
        offers={offers}
        first={FIRST_PRICES}
        className="-mx-2.5 mt-1"
      />
    </div>
  );
}

/** What a place says about itself. */
export function PlaceWords({
  className,
  words: { text, title },
}: {
  className?: string;
  words: NonNullable<InfoBox["words"]>;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const isLong = text.length > FIRST_WORDS;

  return (
    <div className={className}>
      <h3 className="text-muted-foreground">{title}</h3>
      <p
        id={id}
        className={cn(
          "mt-1 text-pretty wrap-break-word",
          isLong && !isOpen && "line-clamp-4",
        )}
      >
        {text}
      </p>
      {isLong ? (
        <Button
          variant="ghost"
          aria-expanded={isOpen}
          aria-controls={id}
          onClick={() => setIsOpen(!isOpen)}
          className="mt-0.5 -ml-2.5 h-8 px-2.5 text-[13px]"
        >
          {t(isOpen ? "showLess" : "showMore")}
        </Button>
      ) : null}
    </div>
  );
}

/** The latest that a place has written on Google. */
export function PlacePosts({
  className,
  openInNewTab,
  posts,
}: {
  className?: string;
  openInNewTab: boolean;
  posts: InfoBox["posts"];
}) {
  const t = useTranslations("Search");

  return (
    <div className={className}>
      <h3 className="text-muted-foreground">{t("infoBoxPosts")}</h3>
      <ul className="mt-1 space-y-3">
        {posts.map(({ link, notes, text, title }) => (
          <li key={`${title} ${text}`}>
            {title ? (
              <p className="font-medium text-pretty text-foreground wrap-break-word">
                {title}
              </p>
            ) : null}
            <p className="text-pretty wrap-break-word">{text}</p>
            <p className="text-[13px] leading-5 text-muted-foreground">
              {notes.join(" · ")}
              {link && hrefOf(link.page) ? (
                <>
                  {notes.length ? " · " : null}
                  <a
                    href={hrefOf(link.page)}
                    {...external(openInNewTab)}
                    className="text-link decoration-1 underline-offset-3 hover:underline"
                  >
                    {link.label}
                  </a>
                </>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
