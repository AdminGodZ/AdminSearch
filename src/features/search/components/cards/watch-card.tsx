"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import {
  OfferList,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import type { WatchCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Three lines of two. */
const FIRST_SERVICES = 6;

/** The services that have a film. */
export function WatchCardPanel({
  card: { services, title },
  ...options
}: SiteOptions & { card: WatchCard }) {
  const t = useTranslations("Search");
  const id = useId();

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={t("watchTitle", { title })} />
      <OfferList
        {...options}
        label={t("watch")}
        offers={services}
        first={FIRST_SERVICES}
        className={cn(
          "-mx-2 mt-3 grid rounded-2xl bg-raised p-1.5",
          services.length > 1 && "sm:grid-cols-2 sm:gap-x-1",
        )}
      />
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
