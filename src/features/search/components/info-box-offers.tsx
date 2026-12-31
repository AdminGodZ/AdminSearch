"use client";

import { useTranslations } from "next-intl";

import {
  OfferList,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import type { OfferGroup } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** The others open on request. */
const FIRST_OFFERS = 3;

/** Where to watch, read, book or buy the subject of the box. */
export function InfoBoxOffers({
  className,
  group: { notes, offers, title },
  ...options
}: SiteOptions & { className?: string; group: OfferGroup }) {
  const t = useTranslations("Search");
  const label = title ?? t("watch");
  // Just names, as of music services, fit next to each other.
  const isShort = offers.every(({ price, terms }) => !price && !terms);

  return (
    <div className={className}>
      <h3 className="text-muted-foreground">
        {label}
        {notes.length ? ` · ${notes.join(" – ")}` : null}
      </h3>
      <OfferList
        {...options}
        label={label}
        offers={offers}
        first={isShort ? 2 * FIRST_OFFERS : FIRST_OFFERS}
        className={cn("-mx-2.5 mt-1", isShort && "grid grid-cols-2")}
        buttonClassName="-ml-2.5"
      />
    </div>
  );
}
