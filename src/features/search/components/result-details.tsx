"use client";

import { Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment } from "react";

import { ResultImage } from "@/features/search/components/result-image";
import type {
  ResultLink,
  ResultRating,
  SearchResult,
} from "@/features/search/types";
import { cn } from "@/lib/utils";

/** What people think of something, with a star behind the number. */
export function Rating({ about, count, value }: ResultRating) {
  const t = useTranslations("Search");

  return (
    <span>
      <span className="sr-only">{t("resultRating")}: </span>
      <span className="font-medium text-foreground tabular-nums">{value}</span>
      <Star
        aria-hidden="true"
        className="mr-1 ml-0.5 inline size-3 fill-foreground align-[-0.05em] text-foreground"
      />
      {[about, count && `(${count})`].filter(Boolean).join(" ")}
    </span>
  );
}

/** What people think of the page, what it costs and the like, in a line. */
export function ResultFacts({
  facts = [],
  rating,
}: Pick<SearchResult, "facts" | "rating">) {
  if (!rating && !facts.length) return null;

  return (
    <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
      {rating ? <Rating {...rating} /> : null}
      {facts.map((fact, index) => (
        <Fragment key={fact}>
          {rating || index ? " · " : null}
          {fact}
        </Fragment>
      ))}
    </p>
  );
}

/** A small picture from the page, or the start of a video. */
export function ResultPicture({
  duration,
  href,
  openInNewTab,
  picture,
}: Pick<SearchResult, "duration" | "picture"> & {
  href: string;
  openInNewTab: boolean;
}) {
  return (
    // The text goes on below it.
    <div className="float-right mt-1 mb-1 ml-4 sm:ml-5">
      {/* biome-ignore lint/a11y/useAnchorContent: The title next to it is the same link, and one is enough for keyboards and screen readers. */}
      <a
        href={href}
        target={openInNewTab ? "_blank" : undefined}
        rel={openInNewTab ? "noreferrer noopener" : undefined}
        tabIndex={-1}
        aria-hidden="true"
        className={cn(
          "relative block overflow-hidden rounded-2xl bg-muted",
          duration ? "aspect-video w-32 sm:w-40" : "size-20 sm:size-24",
        )}
      >
        <ResultImage
          alt=""
          className="size-full object-cover"
          fallback={null}
          sources={[picture]}
        />
        {duration ? (
          <span className="absolute right-1 bottom-1 rounded-md bg-black/75 px-1 text-[11px] leading-4 font-medium text-white tabular-nums">
            {duration}
          </span>
        ) : null}
      </a>
    </div>
  );
}

/** Other pages of the site, or parts of this one. */
export function ResultLinks({
  isCompact,
  links,
  openInNewTab,
}: {
  isCompact: boolean;
  links: ResultLink[];
  openInNewTab: boolean;
}) {
  const t = useTranslations("Search");
  const texts = links.filter(({ snippet }) => snippet).length;
  // A single text among many links would only leave gaps.
  const hasText = !isCompact && texts * 2 >= links.length;
  const hasFacts = links.some(({ facts }) => facts);

  return (
    <ul
      aria-label={t("resultLinks")}
      className={cn(
        hasText
          ? "mt-3 mb-2 grid gap-x-6 gap-y-3 sm:grid-cols-2"
          : hasFacts
            ? "mt-2 space-y-1"
            : "mt-2 flex flex-wrap gap-x-4 gap-y-1",
      )}
    >
      {links.map(({ facts, openUrl, snippet, title, url }) => (
        <li key={openUrl ?? url} className="min-w-0">
          <a
            href={openUrl ?? url}
            target={openInNewTab ? "_blank" : undefined}
            rel={openInNewTab ? "noreferrer noopener" : undefined}
            className={cn(
              "text-link decoration-1 underline-offset-3 visited:text-visited hover:underline",
              hasText ? "text-[15px] leading-6" : "text-[13px] leading-5",
            )}
          >
            {title}
          </a>
          {facts ? (
            <span className="text-xs leading-5 text-muted-foreground">
              {" "}
              · {facts.join(" · ")}
            </span>
          ) : null}
          {hasText && snippet ? (
            <p className="line-clamp-2 text-[13px] leading-5 text-body">
              {snippet}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
