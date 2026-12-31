"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import type { GalleryCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Two lines of four, or three lines of three on a narrow screen. */
const FIRST_ITEMS = 8;

function Portrait({ name, picture }: { name: string; picture?: string }) {
  const [isMissing, setIsMissing] = useState(false);

  return picture && !isMissing ? (
    <Image
      src={picture}
      alt=""
      width={150}
      height={150}
      unoptimized
      loading="lazy"
      className="aspect-square w-full rounded-xl object-cover object-top"
      onError={() => setIsMissing(true)}
    />
  ) : (
    <span
      aria-hidden="true"
      className="grid aspect-square w-full place-items-center rounded-xl bg-accent text-2xl text-muted-foreground"
    >
      {name.charAt(0)}
    </span>
  );
}

/** People or things that are the answer, with a picture each. */
export function GalleryCardPanel({
  card: { items, title },
  navigation,
  showThumbnails,
}: {
  card: GalleryCard;
  navigation: SuggestionNavigation;
  showThumbnails: boolean;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} />
      <ul className="-mx-2 mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-raised p-1.5 sm:grid-cols-4">
        {(isOpen ? items : items.slice(0, FIRST_ITEMS + 1)).map(
          ({ name, note, picture, query }, index) => (
            <li
              key={`${name} ${note}`}
              className={cn(
                "min-w-0",
                !isOpen && index === FIRST_ITEMS && "sm:hidden",
              )}
            >
              <QueryLink
                {...navigation}
                query={query}
                className="block h-full rounded-2xl p-1.5 transition-colors hover:bg-hover"
              >
                {showThumbnails ? (
                  <Portrait name={name} picture={picture} />
                ) : null}
                <span className="mt-1.5 block px-0.5 text-[13px] leading-[1.125rem] font-medium wrap-break-word">
                  {name}
                </span>
                {note ? (
                  <span className="line-clamp-2 px-0.5 text-xs leading-4 text-muted-foreground">
                    {note}
                  </span>
                ) : null}
              </QueryLink>
            </li>
          ),
        )}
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
