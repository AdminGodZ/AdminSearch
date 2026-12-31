"use client";

import { MessageCircle } from "lucide-react";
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
  external,
  hrefOf,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import { ResultImage } from "@/features/search/components/result-image";
import { hostOf } from "@/features/search/components/result-source";
import { getFaviconUrl } from "@/features/search/lib/favicon-url";
import { useIsBrowser } from "@/features/search/lib/match-time";
import { describeAge } from "@/features/search/lib/media-age";
import type { MediaCard, MediaItem } from "@/features/search/types";
import { cn } from "@/lib/utils";

type Options = SiteOptions & { showThumbnails: boolean };

/** The others open on request. */
const FIRST_ITEMS = 4;

const LISTS = {
  news: "sm:grid-cols-2",
  posts: "",
  videos: "sm:grid-cols-3",
  // Two and a half on a phone, so that it is clear that there are more.
  clips:
    "[scrollbar-width:none] max-sm:auto-cols-[calc((100%-0.5rem)/2.5)] max-sm:grid-flow-col max-sm:overflow-x-auto sm:grid-cols-4",
};
const ITEMS = {
  news: "gap-3",
  posts: "justify-between gap-4",
  videos: "gap-3 sm:flex-col sm:gap-2",
  clips: "flex-col gap-2",
};
const PICTURES = {
  news: "size-20",
  posts: "order-last size-20",
  videos: "aspect-video w-32 sm:w-full",
  clips: "aspect-2/3 w-full",
};

function Picture({
  item: { duration, picture },
  kind,
}: {
  item: MediaItem;
  kind: MediaCard["kind"];
}) {
  const isVideo = kind === "videos" || kind === "clips";
  if (!picture && !isVideo) return null;

  return (
    <span
      className={cn(
        "relative block shrink-0 self-start overflow-hidden rounded-xl bg-accent",
        PICTURES[kind],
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
    </span>
  );
}

function Logo({
  faviconResolver,
  item: { logo, page },
}: Pick<SiteOptions, "faviconResolver"> & { item: MediaItem }) {
  const [isMissing, setIsMissing] = useState(false);
  const source =
    logo ??
    (page.url ? getFaviconUrl(hostOf(page.url), faviconResolver) : undefined);

  return source && !isMissing ? (
    <Image
      src={source}
      alt=""
      width={16}
      height={16}
      unoptimized
      loading="lazy"
      referrerPolicy="no-referrer"
      // Many of them are made for white only.
      className="size-4 shrink-0 rounded-[0.3rem] bg-white object-contain"
      onError={() => setIsMissing(true)}
    />
  ) : null;
}

function Item({
  faviconResolver,
  item,
  kind,
  openInNewTab,
  showFavicons,
  showThumbnails,
}: Options & { item: MediaItem; kind: MediaCard["kind"] }) {
  const { author, comment, note, page, title } = item;
  const t = useTranslations("Search");
  const locale = useLocale();
  const isBrowser = useIsBrowser();
  const href = hrefOf(page);
  const age = isBrowser ? describeAge(item, locale) : item.age;
  const isSmall = kind === "videos" || kind === "clips";
  // Almost all videos are on the same site.
  const names = [author, author && kind === "videos" ? undefined : page.site];
  const source = (
    <span className="flex min-w-0 items-center gap-1.5">
      {showFavicons && kind !== "videos" ? (
        <Logo item={item} faviconResolver={faviconResolver} />
      ) : null}
      <span className="truncate">{names.filter(Boolean).join(" · ")}</span>
    </span>
  );
  const facts = [note, age].filter(Boolean).join(" · ");

  return (
    <div
      className={cn(
        "relative flex h-full min-w-0 rounded-xl p-2 transition-colors has-key-focus:bg-hover",
        href && "hover:bg-hover",
        ITEMS[kind],
      )}
    >
      {showThumbnails ? <Picture item={item} kind={kind} /> : null}
      <div className="min-w-0 flex-1 text-xs leading-4 text-muted-foreground">
        {kind === "news" ? <div className="mb-1">{source}</div> : null}
        <h3
          className={cn(
            "line-clamp-3 text-sm leading-[1.1875rem] text-foreground wrap-anywhere",
            isSmall && "text-[13px] leading-[1.125rem]",
            kind !== "posts" && "font-medium",
          )}
        >
          {href ? (
            <a
              href={href}
              {...external(openInNewTab)}
              className="[--focus-fill:transparent] after:absolute after:inset-0"
            >
              {title}
            </a>
          ) : (
            title
          )}
        </h3>
        {comment ? (
          <p className="mt-1.5 flex gap-1.5">
            <MessageCircle
              aria-hidden="true"
              className="mt-px size-3.5 shrink-0"
              strokeWidth={1.75}
            />
            <span className="sr-only">{t("mediaComment")}: </span>
            <span className="line-clamp-2 min-w-0 wrap-anywhere">
              {comment}
            </span>
          </p>
        ) : null}
        {kind === "news" ? null : (
          <div className={kind === "posts" ? "mt-1.5" : "mt-1"}>{source}</div>
        )}
        {facts ? <p className="mt-0.5">{facts}</p> : null}
      </div>
    </div>
  );
}

/** What others report, write and film about the subject of the search. */
export function MediaCardPanel({
  card: { items, kind, title },
  ...options
}: Options & { card: MediaCard }) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title ?? t(`mediaKind.${kind}`)} />
      <ul
        className={cn(
          "-mx-2 mt-3 grid gap-1 rounded-2xl bg-raised p-1.5",
          LISTS[kind],
          kind === "videos" && items.length === 4 && "sm:grid-cols-4",
        )}
      >
        {(isOpen ? items : items.slice(0, FIRST_ITEMS)).map((item) => (
          <li key={item.title} className="min-w-0">
            <Item item={item} kind={kind} {...options} />
          </li>
        ))}
      </ul>
      {items.length > FIRST_ITEMS ? (
        <ShowAllButton
          count={items.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
        />
      ) : null}
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
