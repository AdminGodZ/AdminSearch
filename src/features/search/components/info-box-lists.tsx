"use client";

import { useState } from "react";

import { ShowAllButton } from "@/features/search/components/cards/card-shell";
import {
  PictureRow,
  PictureTile,
} from "@/features/search/components/cards/picture-tile";
import type { SuggestionNavigation } from "@/features/search/components/query-suggestions";
import type { InfoBox } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** One line of pictures; the others open on request. */
const FIRST_ITEMS = 4;

/** What belongs to the subject: a cast, the songs of a band, artworks. */
export function InfoBoxPictures({
  className,
  list: { isRows, items, title },
  navigation,
  showThumbnails,
}: {
  className?: string;
  list: InfoBox["lists"][number];
  navigation: SuggestionNavigation;
  showThumbnails: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className={className}>
      <h3 className="text-muted-foreground">{title}</h3>
      <ul
        className={cn(
          "mt-1",
          isRows ? "-mx-2.5" : "-mx-1 grid grid-cols-4 text-foreground",
        )}
      >
        {(isOpen ? items : items.slice(0, FIRST_ITEMS)).map((item) => (
          <li key={item.name} className="min-w-0">
            {isRows ? (
              <PictureRow
                item={item}
                navigation={navigation}
                showThumbnails={showThumbnails}
              />
            ) : (
              <PictureTile
                isSmall
                item={item}
                navigation={navigation}
                showThumbnails={showThumbnails}
              />
            )}
          </li>
        ))}
      </ul>
      {items.length > FIRST_ITEMS ? (
        <ShowAllButton
          count={items.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
          className="-ml-2.5"
        />
      ) : null}
    </div>
  );
}
