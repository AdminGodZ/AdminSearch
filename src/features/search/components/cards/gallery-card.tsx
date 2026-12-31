"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import { PictureTile } from "@/features/search/components/cards/picture-tile";
import type { SuggestionNavigation } from "@/features/search/components/query-suggestions";
import type { AnswerCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Two lines of four, or three lines of three on a narrow screen. */
const FIRST_ITEMS = 8;

/** People or things that are the answer, with a picture each. */
export function GalleryCardPanel({
  card: { after, items, title },
  navigation,
  showThumbnails,
}: {
  card: Extract<AnswerCard, { kind: "gallery" }>;
  navigation: SuggestionNavigation;
  showThumbnails: boolean;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  // What goes with the search takes less space than what answers it.
  const isSmall = Boolean(after);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} />
      <ul
        className={cn(
          "-mx-2 mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-raised p-1.5",
          isSmall ? "sm:grid-cols-6" : "sm:grid-cols-4",
        )}
      >
        {(isOpen ? items : items.slice(0, FIRST_ITEMS + 1)).map(
          (item, index) => (
            <li
              key={`${item.name} ${item.note}`}
              className={cn(
                "min-w-0",
                !isOpen && index === FIRST_ITEMS && "sm:hidden",
              )}
            >
              <PictureTile
                item={item}
                isSmall={isSmall}
                navigation={navigation}
                showThumbnails={showThumbnails}
              />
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
