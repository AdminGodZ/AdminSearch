"use client";

import { useLocale } from "next-intl";

import { AnimalsCardPanel } from "@/features/search/components/cards/animals-card";
import { ClockCardPanel } from "@/features/search/components/cards/clock-card";
import { EpisodesCardPanel } from "@/features/search/components/cards/episodes-card";
import { EventsCardPanel } from "@/features/search/components/cards/events-card";
import { ExchangeCardPanel } from "@/features/search/components/cards/exchange-card";
import { FaresCardPanel } from "@/features/search/components/cards/fares-card";
import { FlightCardPanel } from "@/features/search/components/cards/flight-card";
import { GalleryCardPanel } from "@/features/search/components/cards/gallery-card";
import { ImagesCardPanel } from "@/features/search/components/cards/images-card";
import { JobsCardPanel } from "@/features/search/components/cards/jobs-card";
import { LinksCardPanel } from "@/features/search/components/cards/links-card";
import { ListingCardPanel } from "@/features/search/components/cards/listing-card";
import { MediaCardPanel } from "@/features/search/components/cards/media-card";
import { PlacesCardPanel } from "@/features/search/components/cards/places-card";
import { PriceCardPanel } from "@/features/search/components/cards/price-card";
import { PronunciationCardPanel } from "@/features/search/components/cards/pronunciation-card";
import { QuakesCardPanel } from "@/features/search/components/cards/quakes-card";
import { QuestionsCardPanel } from "@/features/search/components/cards/questions-card";
import { RouteCardPanel } from "@/features/search/components/cards/route-card";
import { ShowtimesCardPanel } from "@/features/search/components/cards/showtimes-card";
import type { SiteOptions } from "@/features/search/components/cards/site-offers";
import { SportsCardPanel } from "@/features/search/components/cards/sports-card";
import { TrainsCardPanel } from "@/features/search/components/cards/trains-card";
import { TranslationCardPanel } from "@/features/search/components/cards/translation-card";
import { WatchCardPanel } from "@/features/search/components/cards/watch-card";
import { WeatherCardPanel } from "@/features/search/components/cards/weather-card";
import type { SuggestionNavigation } from "@/features/search/components/query-suggestions";
import { ShortAnswer } from "@/features/search/components/search-answers";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { AnswerCard, FactCard } from "@/features/search/types";
import type { UnitSystem } from "@/features/settings/lib/preferences";
import { cn } from "@/lib/utils";

type Options = SiteOptions & {
  navigation: SuggestionNavigation;
  showThumbnails: boolean;
  units: UnitSystem;
};

export type AnswerCardsProps = Options & {
  cards: AnswerCard[];
  /** Whether the results are already being read. */
  isLate: boolean;
};

function Card({ card, units, ...options }: Options & { card: AnswerCard }) {
  switch (card.kind) {
    case "animals":
      return <AnimalsCardPanel card={card} {...options} />;
    case "clock":
      return <ClockCardPanel card={card} />;
    case "episodes":
      return <EpisodesCardPanel card={card} {...options} />;
    case "events":
      return <EventsCardPanel card={card} {...options} />;
    case "exchange":
      return <ExchangeCardPanel card={card} />;
    case "fact":
      return <Fact card={card} />;
    case "fares":
      return <FaresCardPanel card={card} {...options} />;
    case "flight":
      return <FlightCardPanel card={card} />;
    case "gallery":
      return <GalleryCardPanel card={card} {...options} />;
    case "images":
      return <ImagesCardPanel card={card} {...options} />;
    case "jobs":
      return <JobsCardPanel card={card} {...options} />;
    case "links":
      return <LinksCardPanel card={card} {...options} />;
    case "news":
    case "posts":
    case "videos":
    case "clips":
      return <MediaCardPanel card={card} {...options} />;
    case "products":
    case "recipes":
    case "tours":
      return <ListingCardPanel card={card} {...options} />;
    case "places":
      return <PlacesCardPanel card={card} {...options} />;
    case "price":
      return <PriceCardPanel card={card} {...options} />;
    case "pronunciation":
      return <PronunciationCardPanel card={card} {...options} />;
    case "quakes":
      return <QuakesCardPanel card={card} />;
    case "questions":
      return <QuestionsCardPanel card={card} {...options} />;
    case "route":
      return <RouteCardPanel card={card} />;
    case "showtimes":
      return <ShowtimesCardPanel card={card} {...options} />;
    case "sports":
      return <SportsCardPanel card={card} />;
    case "trains":
      return <TrainsCardPanel card={card} {...options} />;
    case "translation":
      return <TranslationCardPanel card={card} />;
    case "watch":
      return <WatchCardPanel card={card} {...options} />;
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

/** A page can have several cards of posts, with different titles. */
function keyOf(card: AnswerCard) {
  return "title" in card ? `${card.kind} ${card.title}` : card.kind;
}

/** The finished answers that Google shows above the results or between them. */
export function AnswerCards({
  cards,
  className,
  isLate,
  ...options
}: AnswerCardsProps & {
  /** Takes back the space above a late card until it opens. */
  className?: string;
}) {
  return cards.map((card) =>
    isLate ? (
      // They move down for it instead of jumping.
      <div
        key={keyOf(card)}
        className={cn(
          "appear grid grid-rows-[1fr] transition-[grid-template-rows,margin] duration-200 ease-out starting:-mt-5 starting:grid-rows-[0fr]",
          className,
        )}
      >
        <div className="min-h-0 overflow-hidden md:-mx-5 md:px-5">
          <Card card={card} {...options} />
        </div>
      </div>
    ) : (
      <Card key={keyOf(card)} card={card} {...options} />
    ),
  );
}
