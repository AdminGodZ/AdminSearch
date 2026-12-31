"use client";

import { useLocale } from "next-intl";

import { ClockCardPanel } from "@/features/search/components/cards/clock-card";
import { ExchangeCardPanel } from "@/features/search/components/cards/exchange-card";
import { FaresCardPanel } from "@/features/search/components/cards/fares-card";
import { FlightCardPanel } from "@/features/search/components/cards/flight-card";
import { PriceCardPanel } from "@/features/search/components/cards/price-card";
import { QuakesCardPanel } from "@/features/search/components/cards/quakes-card";
import { RouteCardPanel } from "@/features/search/components/cards/route-card";
import { SportsCardPanel } from "@/features/search/components/cards/sports-card";
import { TrainsCardPanel } from "@/features/search/components/cards/trains-card";
import { TranslationCardPanel } from "@/features/search/components/cards/translation-card";
import { WeatherCardPanel } from "@/features/search/components/cards/weather-card";
import { ShortAnswer } from "@/features/search/components/search-answers";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { AnswerCard, FactCard } from "@/features/search/types";
import type { UnitSystem } from "@/features/settings/lib/preferences";

type Options = { units: UnitSystem };

function Card({ card, units }: Options & { card: AnswerCard }) {
  switch (card.kind) {
    case "clock":
      return <ClockCardPanel card={card} />;
    case "exchange":
      return <ExchangeCardPanel card={card} />;
    case "fact":
      return <Fact card={card} />;
    case "fares":
      return <FaresCardPanel card={card} />;
    case "flight":
      return <FlightCardPanel card={card} />;
    case "price":
      return <PriceCardPanel card={card} />;
    case "quakes":
      return <QuakesCardPanel card={card} />;
    case "route":
      return <RouteCardPanel card={card} />;
    case "sports":
      return <SportsCardPanel card={card} />;
    case "trains":
      return <TrainsCardPanel card={card} />;
    case "translation":
      return <TranslationCardPanel card={card} />;
    case "weather":
      return <WeatherCardPanel card={card} units={units} />;
  }
}

function Fact({ card: { notes, title, value } }: { card: FactCard }) {
  const locale = useLocale();

  return (
    <ShortAnswer
      title={title}
      value={localizeTimes(value, locale)}
      notes={notes.map((note) => localizeTimes(note, locale))}
    />
  );
}

/** The finished answers that Google shows above the results of a search. */
export function AnswerCards({
  cards,
  isLate,
  ...options
}: Options & {
  cards: AnswerCard[];
  /** Whether the results are already being read. */
  isLate: boolean;
}) {
  return cards.map((card) =>
    isLate ? (
      // They move down for it instead of jumping.
      <div
        key={card.kind}
        className="appear grid grid-rows-[1fr] transition-[grid-template-rows,margin] duration-200 ease-out starting:-mt-5 starting:grid-rows-[0fr]"
      >
        <div className="min-h-0 overflow-hidden md:-mx-5 md:px-5">
          <Card card={card} {...options} />
        </div>
      </div>
    ) : (
      <Card key={card.kind} card={card} {...options} />
    ),
  );
}
