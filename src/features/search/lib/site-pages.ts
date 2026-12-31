import type { AnswerCard, InfoBox, SiteOffer } from "../types.ts";

/** Changes a page on another site into what another part of the app needs. */
type PageMap<From, To> = (page: From) => To;

function mapOffers<From, To>(
  offers: SiteOffer<From>[],
  map: PageMap<From, To>,
): SiteOffer<To>[] {
  return offers.map((offer) => ({ ...offer, page: map(offer.page) }));
}

function mapLinks<From, To, Link extends { page: From }>(
  links: Link[],
  map: PageMap<From, To>,
) {
  return links.map((link) => ({ ...link, page: map(link.page) }));
}

/** An info box with all its pages changed. */
export function mapInfoBoxPages<From, To>(
  box: InfoBox<From>,
  map: PageMap<From, To>,
): InfoBox<To> {
  return {
    ...box,
    source: box.source && map(box.source),
    scores: mapLinks(box.scores, map),
    links: mapLinks(box.links, map),
    offers: box.offers.map((group) => ({
      ...group,
      offers: mapOffers(group.offers, map),
    })),
    posts: box.posts.map((post) => ({
      ...post,
      link: post.link && { ...post.link, page: map(post.link.page) },
    })),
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
    case "places":
      return {
        ...card,
        places: card.places.map((place) => ({
          ...place,
          links: mapOffers(place.links, map),
        })),
      };
    case "news":
    case "posts":
    case "videos":
    case "clips":
      return { ...card, items: mapLinks(card.items, map) };
    case "products":
    case "recipes":
    case "tours":
      return { ...card, items: mapLinks(card.items, map) };
    case "links":
      return { ...card, items: mapLinks(card.items, map) };
    case "jobs":
      return {
        ...card,
        jobs: card.jobs.map((job) => ({
          ...job,
          offers: mapOffers(job.offers, map),
        })),
      };
    case "images":
      return { ...card, images: mapLinks(card.images, map) };
    default:
      return card;
  }
}
