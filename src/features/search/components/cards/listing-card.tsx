"use client";

import { useTranslations } from "next-intl";
import { Fragment, type ReactNode, useId, useState } from "react";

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
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { Rating } from "@/features/search/components/result-details";
import { ResultImage } from "@/features/search/components/result-image";
import type { ListingCard, ListingItem } from "@/features/search/types";
import { cn } from "@/lib/utils";

type Options = SiteOptions & {
  navigation: SuggestionNavigation;
  showThumbnails: boolean;
};
type Kind = ListingCard["kind"];

/** The others open on request. */
const FIRST_ITEMS = 4;

function Picture({
  item: { badge, picture },
  kind,
}: {
  item: ListingItem;
  kind: Kind;
}) {
  const isProduct = kind === "products";

  return (
    <span
      className={cn(
        "relative block shrink-0 self-start overflow-hidden rounded-xl bg-accent",
        isProduct ? "aspect-square w-full" : "aspect-4/3 w-28 sm:w-full",
        // Shops take their pictures in front of white.
        isProduct && picture && "bg-white",
      )}
    >
      <ResultImage
        alt=""
        className={cn(
          "size-full",
          isProduct ? "object-contain p-2" : "object-cover",
        )}
        fallback={null}
        sources={[picture]}
      />
      {badge ? (
        <span className="absolute top-1 left-1 rounded-md bg-black/75 px-1.5 py-0.5 text-[11px] leading-4 font-medium text-white">
          {badge}
        </span>
      ) : null}
    </span>
  );
}

/** Makes one line of whatever there is. */
function Line({ parts }: { parts: { key: string; content: ReactNode }[] }) {
  return parts.length ? (
    <p className="mt-0.5">
      {parts.map(({ content, key }, index) => (
        <Fragment key={key}>
          {index ? " · " : null}
          {content}
        </Fragment>
      ))}
    </p>
  ) : null;
}

function Item({
  item,
  kind,
  navigation,
  openInNewTab,
  showThumbnails,
}: Options & { item: ListingItem; kind: Kind }) {
  const { badge, facts, ingredients, oldPrice, page, price, rating, title } =
    item;
  const t = useTranslations("Search");
  const href = hrefOf(page);
  const link = "[--focus-fill:transparent] after:absolute after:inset-0";
  const isProduct = kind === "products";

  return (
    <div
      className={cn(
        "relative flex h-full min-w-0 rounded-xl p-2 transition-colors hover:bg-hover has-key-focus:bg-hover",
        isProduct ? "flex-col gap-2" : "gap-3 sm:flex-col sm:gap-2",
      )}
    >
      {showThumbnails ? <Picture item={item} kind={kind} /> : null}
      <div className="min-w-0 flex-1 text-xs leading-4 text-muted-foreground">
        <h3 className="line-clamp-3 text-[13px] leading-[1.125rem] font-medium text-foreground wrap-anywhere">
          {href ? (
            <a href={href} {...external(openInNewTab)} className={link}>
              {title}
            </a>
          ) : (
            <QueryLink {...navigation} query={title} className={link}>
              {title}
            </QueryLink>
          )}
        </h3>
        {price ? (
          <p className="mt-1 text-sm leading-5">
            <span className="font-medium text-foreground tabular-nums">
              {price}
            </span>
            {oldPrice ? (
              <>
                {" "}
                <span className="sr-only">{t("listingOldPrice")}: </span>
                <s className="text-xs tabular-nums">{oldPrice}</s>
              </>
            ) : null}
          </p>
        ) : null}
        <p className="mt-0.5 truncate">{page.site}</p>
        <Line
          parts={[
            ...(badge && !showThumbnails
              ? [{ key: "badge", content: badge }]
              : []),
            ...(rating
              ? [{ key: "rating", content: <Rating {...rating} /> }]
              : []),
            ...facts.map((fact) => ({ key: fact, content: fact })),
          ]}
        />
        {ingredients ? (
          <p className="mt-1 line-clamp-2">{ingredients}</p>
        ) : null}
      </div>
    </div>
  );
}

/** What there is to buy, to cook or to do. */
export function ListingCardPanel({
  card: { items, kind },
  ...options
}: Options & { card: ListingCard }) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={t(`listingKind.${kind}`)} />
      <ul
        className={cn(
          "-mx-2 mt-3 grid gap-1 rounded-2xl bg-raised p-1.5",
          kind === "products"
            ? // Two and a bit on a phone, so that it is clear that there are more.
              "[scrollbar-width:none] max-sm:auto-cols-[calc((100%-0.5rem)/2.3)] max-sm:grid-flow-col max-sm:overflow-x-auto sm:grid-cols-4"
            : "sm:grid-cols-3",
        )}
      >
        {(isOpen ? items : items.slice(0, FIRST_ITEMS)).map((item) => (
          <li key={`${item.title} ${item.page.site}`} className="min-w-0">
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
      <CardFooter
        notes={[
          kind === "products" ? t("listingSearches") : undefined,
          t("cardsBy"),
        ]}
      />
    </CardShell>
  );
}
