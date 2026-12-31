"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import {
  CardFooter,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import { PriceChart } from "@/features/search/components/cards/price-chart";
import { formatMoney } from "@/features/search/lib/money";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { PriceCard, PriceChange } from "@/features/search/types";
import { cn } from "@/lib/utils";

export function PriceCardPanel({
  card: { change, chart, currency, facts, name, outside, price, symbol, time },
}: {
  card: PriceCard;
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

      <CardFooter notes={[time && localizeTimes(time, locale), t("cardsBy")]} />
    </CardShell>
  );
}

function Change({ change: { percent, trend } }: { change: PriceChange }) {
  const Arrow = trend === "down" ? ArrowDown : ArrowUp;

  return (
    <span
      className={cn(
        "flex h-7 items-center gap-1 rounded-lg px-2 font-medium",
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
