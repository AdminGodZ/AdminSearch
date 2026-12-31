"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import {
  CardFooter,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import { PriceChart } from "@/features/search/components/cards/price-chart";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { formatMoney } from "@/features/search/lib/money";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type {
  PriceCard,
  PriceChange,
  RelatedPrice,
} from "@/features/search/types";
import { cn } from "@/lib/utils";

const trendColors: Record<PriceChange["trend"], string> = {
  down: "text-fall",
  flat: "text-muted-foreground",
  up: "text-rise",
};

/** Prices of the like, each of which leads to a search for it. */
function RelatedPrices({
  navigation,
  prices,
}: {
  navigation: SuggestionNavigation;
  prices: RelatedPrice[];
}) {
  const t = useTranslations("Search");
  const id = useId();

  return (
    <>
      <h3 id={id} className="mt-5 text-[13px] leading-5 font-medium">
        {t("priceRelated")}
      </h3>
      <ul
        aria-labelledby={id}
        className="-mx-2 mt-1.5 grid gap-x-3 rounded-2xl bg-raised p-1.5 sm:grid-cols-2"
      >
        {prices.map(({ change, name, query, value }) => (
          <li key={name} className="min-w-0">
            <QueryLink
              {...navigation}
              query={query}
              className="flex min-h-10 items-center gap-3 rounded-xl px-2.5 py-1.5 text-[13px] leading-5 transition-colors hover:bg-hover"
            >
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="shrink-0 tabular-nums">{value}</span>
              {change ? (
                <span
                  className={cn(
                    "min-w-14 shrink-0 text-right font-medium tabular-nums",
                    trendColors[change.trend],
                  )}
                >
                  {change.trend === "down"
                    ? "−"
                    : change.trend === "up"
                      ? "+"
                      : null}
                  {change.percent}
                </span>
              ) : null}
            </QueryLink>
          </li>
        ))}
      </ul>
    </>
  );
}

export function PriceCardPanel({
  card: {
    change,
    chart,
    currency,
    facts,
    name,
    outside,
    price,
    related,
    symbol,
    time,
  },
  navigation,
}: {
  card: PriceCard;
  navigation: SuggestionNavigation;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const id = useId();

  return (
    <CardShell labelledBy={`${id}-title`}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2
          id={`${id}-title`}
          className="text-[17px] leading-6 font-medium tracking-[-0.006em] text-balance wrap-break-word"
        >
          {name}
        </h2>
        {symbol ? (
          <p className="text-[13px] leading-5 text-muted-foreground">
            {symbol}
          </p>
        ) : null}
      </header>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p className="text-[40px] leading-[48px] tracking-[-0.04em]">
          {price}
          {currency ? (
            <span className="ml-1.5 text-[17px] tracking-normal text-muted-foreground">
              {currency}
            </span>
          ) : null}
        </p>
        {change ? (
          <p className="flex items-center gap-2 text-sm leading-5 text-muted-foreground">
            <Change change={change} />
            {[change.amount, change.period].filter(Boolean).join(" ")}
          </p>
        ) : null}
      </div>
      {outside ? (
        <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
          {outside.label}{" "}
          <span className="text-foreground">{outside.price}</span>{" "}
          {outside.change
            ? `${outside.change.amount ?? ""} (${outside.change.percent})`
            : null}
        </p>
      ) : null}

      {chart ? (
        <PriceChart
          chart={chart}
          className="mt-5"
          formatPrice={(value) => formatMoney(value, locale)}
          trend={change?.trend ?? "flat"}
        />
      ) : null}

      {facts.length ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-8 gap-y-1.5 text-[13px] leading-5 sm:grid-cols-3">
          {facts.map(({ label, value }) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="min-w-0 text-muted-foreground">{label}</dt>
              <dd className="shrink-0 tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {related.length ? (
        <RelatedPrices prices={related} navigation={navigation} />
      ) : null}

      <CardFooter notes={[time && localizeTimes(time, locale), t("cardsBy")]} />
    </CardShell>
  );
}

function Change({ change: { percent, trend } }: { change: PriceChange }) {
  const Arrow = trend === "down" ? ArrowDown : ArrowUp;

  return (
    <span
      className={cn(
        "flex h-7 items-center gap-1 rounded-full px-2 font-medium",
        trend === "up"
          ? "bg-rise/12 text-rise"
          : trend === "down"
            ? "bg-fall/12 text-fall"
            : "bg-accent text-foreground",
      )}
    >
      {trend === "flat" ? null : (
        <Arrow aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
      )}
      <span className="sr-only">{trend === "down" ? "−" : null}</span>
      {percent}
    </span>
  );
}
