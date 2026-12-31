"use client";

import Image from "next/image";
import { useState } from "react";

import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import type { PictureItem } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** A square picture, or the first letter of the name without one. */
export function Portrait({
  className,
  name,
  picture,
}: Pick<PictureItem, "name" | "picture"> & { className?: string }) {
  const [isMissing, setIsMissing] = useState(false);

  return picture && !isMissing ? (
    <Image
      src={picture}
      alt=""
      width={150}
      height={150}
      unoptimized
      loading="lazy"
      className={cn(
        "aspect-square w-full rounded-xl object-cover object-top",
        className,
      )}
      onError={() => setIsMissing(true)}
    />
  ) : (
    <span
      aria-hidden="true"
      className={cn(
        "grid aspect-square w-full place-items-center rounded-xl bg-accent text-2xl text-muted-foreground",
        className,
      )}
    >
      {name.charAt(0)}
    </span>
  );
}

type PictureLinkProps = {
  item: PictureItem;
  navigation: SuggestionNavigation;
  showThumbnails: boolean;
};

/** A picture with the name below it, which starts a search. */
export function PictureTile({
  isSmall,
  item: { name, note, picture, query },
  navigation,
  showThumbnails,
}: PictureLinkProps & { isSmall?: boolean }) {
  return (
    <QueryLink
      {...navigation}
      query={query}
      className={cn(
        "block h-full transition-colors hover:bg-hover",
        isSmall ? "rounded-xl p-1" : "rounded-2xl p-1.5",
      )}
    >
      {showThumbnails ? (
        <Portrait
          name={name}
          picture={picture}
          className={isSmall ? "rounded-lg" : undefined}
        />
      ) : null}
      <span
        className={cn(
          "mt-1.5 block font-medium wrap-break-word",
          isSmall
            ? "line-clamp-3 text-xs leading-4 tracking-[-0.01em]"
            : "px-0.5 text-[13px] leading-[1.125rem]",
        )}
      >
        {name}
      </span>
      {note ? (
        <span
          className={cn(
            "line-clamp-2 text-xs leading-4 wrap-break-word hyphens-auto text-muted-foreground",
            !isSmall && "px-0.5",
          )}
        >
          {note}
        </span>
      ) : null}
    </QueryLink>
  );
}

/** A small picture with the name next to it, which starts a search. */
export function PictureRow({
  item: { name, note, picture, query },
  navigation,
  showThumbnails,
}: PictureLinkProps) {
  return (
    <QueryLink
      {...navigation}
      query={query}
      className="flex items-center gap-3 rounded-xl px-2.5 py-1.5 transition-colors hover:bg-hover"
    >
      {showThumbnails ? (
        <Portrait
          name={name}
          picture={picture}
          className="size-10 shrink-0 rounded-lg text-base"
        />
      ) : null}
      <span className="min-w-0 text-[13px] leading-[1.125rem]">
        <span className="line-clamp-2 font-medium wrap-break-word text-foreground">
          {name}
        </span>
        {note ? (
          <span className="line-clamp-1 text-muted-foreground">{note}</span>
        ) : null}
      </span>
    </QueryLink>
  );
}
