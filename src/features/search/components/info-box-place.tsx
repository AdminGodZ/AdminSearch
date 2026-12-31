"use client";

import { Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  external,
  hrefOf,
  OfferButton,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import type { InfoBox, SiteOffer } from "@/features/search/types";
import { cn } from "@/lib/utils";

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
                className="h-8 rounded-full bg-raised px-3 text-[13px]"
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

/** What people wrote about a place on Google, each in a sentence. */
export function PlaceQuotes({
  className,
  quotes,
}: {
  className?: string;
  quotes: InfoBox["quotes"];
}) {
  const t = useTranslations("Search");

  return (
    <div className={className}>
      <h3 className="text-muted-foreground">{t("infoBoxQuotes")}</h3>
      <ul className="mt-1 space-y-2">
        {quotes.map(({ stars, text }) => (
          <li key={text} className="flex gap-2.5">
            <span className="flex h-[1.375rem] min-w-7 shrink-0 items-center gap-0.5 font-medium text-foreground tabular-nums">
              <span className="sr-only">{t("infoBoxStars", { stars })}</span>
              <span aria-hidden="true">{stars}</span>
              <Star
                aria-hidden="true"
                className="size-3 fill-foreground text-foreground"
              />
            </span>
            <q className="min-w-0 text-pretty wrap-break-word">{text}</q>
          </li>
        ))}
      </ul>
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
