import type { AnswerCard, InfoBox, SiteOffer } from "../types.ts";

/** Changes a page on another site into what another part of the app needs. */
type PageMap<From, To> = (page: From) => To;

function mapOffers<From, To>(
  offers: SiteOffer<From>[],
  map: PageMap<From, To>,
): SiteOffer<To>[] {
  return offers.map((offer) => ({ ...offer, page: map(offer.page) }));
}

/** An info box with all its pages changed. */
export function mapInfoBoxPages<From, To>(
  box: InfoBox<From>,
  map: PageMap<From, To>,
): InfoBox<To> {
  return {
    ...box,
    source: box.source && map(box.source),
    scores: box.scores.map((score) => ({ ...score, page: map(score.page) })),
    services: mapOffers(box.services, map),
    profiles: box.profiles.map(map),
  };
}

/** A card with all its pages changed. Most cards have none. */
export function mapCardPages<From, To>(
  card: AnswerCard<From>,
  map: PageMap<From, To>,
): AnswerCard<To> {
  switch (card.kind) {
    case "watch":
      return { ...card, services: mapOffers(card.services, map) };
    case "episodes":
      return {
        ...card,
        episodes: card.episodes.map((episode) => ({
          ...episode,
          services: mapOffers(episode.services, map),
        })),
      };
    case "events":
      return {
        ...card,
        events: card.events.map((event) => ({
          ...event,
          tickets: mapOffers(event.tickets, map),
        })),
      };
    default:
      return card;
  }
}
