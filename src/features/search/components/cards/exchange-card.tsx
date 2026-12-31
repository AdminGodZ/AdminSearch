"use client";

import { ArrowLeftRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  CardFooter,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import { PriceChart } from "@/features/search/components/cards/price-chart";
import { formatMoney, parseMoney } from "@/features/search/lib/money";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type {
  PriceChart as Chart,
  ExchangeCard,
} from "@/features/search/types";

/** Which way the price went over the time of the chart. */
function trendOf(chart: Chart) {
  const points = chart.lines.flatMap((line) => line.points);
  const first = points[0]?.[1] ?? 0;
  const last = points.at(-1)?.[1] ?? 0;
  return last > first ? "up" : last < first ? "down" : "flat";
}

export function ExchangeCardPanel({
  card: { amount, chart, from, rate, source, time, to },
}: {
  card: ExchangeCard;
}) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const id = useId();
  const [isSwapped, setIsSwapped] = useState(false);
  // What was typed last, and in which currency; the other one follows.
  const [typed, setTyped] = useState({ text: "", currency: from, amount });
  const worth = (currency: string) =>
    typed.currency === currency
      ? typed.amount
      : currency === to
        ? typed.amount * rate
        : typed.amount / rate;
  const textOf = (currency: string) =>
    typed.text && typed.currency === currency
      ? typed.text
      : currency === from && worth(from) === amount && Number.isInteger(amount)
        ? new Intl.NumberFormat(locale).format(amount)
        : formatMoney(worth(currency), locale);
  const currencies = isSwapped ? [to, from] : [from, to];

  return (
    <CardShell labelledBy={`${id}-title`}>
      <h2
        id={`${id}-title`}
        className="text-[13px] leading-5 text-muted-foreground"
      >
        {t("rate", {
          from,
          to,
          rate: new Intl.NumberFormat(locale, {
            maximumSignificantDigits: rate >= 1000 ? 7 : 5,
          }).format(rate),
        })}
      </h2>

      <div className="mt-2 flex items-center gap-2 max-sm:flex-col max-sm:items-stretch">
        {currencies.map((currency, index) => (
          <Fragment key={currency}>
            {index ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0 max-sm:-my-1 max-sm:self-center"
                aria-label={t("swapCurrencies")}
                onClick={() => setIsSwapped(!isSwapped)}
              >
                <ArrowLeftRight
                  className="size-4.5 max-sm:rotate-90"
                  strokeWidth={1.75}
                />
              </Button>
            ) : null}
            <label className="block min-w-0 flex-1 cursor-text rounded-2xl bg-raised px-4 pt-2.5 pb-3 transition-colors focus-within:bg-field-hover has-key-focus:bg-focus">
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                aria-label={t("amountIn", { currency })}
                className="w-full bg-transparent text-[30px] leading-9 tracking-[-0.03em] outline-none"
                value={textOf(currency)}
                onFocus={(event) => event.currentTarget.select()}
                onChange={({ currentTarget: { value } }) =>
                  setTyped({
                    text: value,
                    currency,
                    amount: parseMoney(value, locale) ?? 0,
                  })
                }
              />
              <span className="block truncate text-[13px] leading-5 text-muted-foreground">
                {currency}
              </span>
            </label>
          </Fragment>
        ))}
      </div>

      {chart ? (
        <PriceChart
          chart={chart}
          className="mt-6"
          formatPrice={(value) => formatMoney(value, locale)}
          trend={trendOf(chart)}
        />
      ) : null}

      <CardFooter
        notes={[time && localizeTimes(time, locale), source, t("cardsBy")]}
      />
    </CardShell>
  );
}
