import type {
  AnswerCard,
  BusyTimes,
  ImageItem,
  InfoBox,
  InfoBoxFact,
  PictureItem,
  SiteOffer,
  SitePage,
} from "@/features/search/types";
import { isPictureAddress } from "./picture-address.ts";
import { normalizeWebUrl } from "./safe-url.ts";
import { mapCardPages, mapInfoBoxPages } from "./site-pages.ts";
import { isSoundAddress } from "./sound-address.ts";

const CARD_KINDS: AnswerCard["kind"][] = [
  "animals",
  "clips",
  "clock",
  "episodes",
  "events",
  "exchange",
  "fact",
  "fares",
  "flight",
  "gallery",
  "images",
  "jobs",
  "links",
  "news",
  "places",
  "posts",
  "price",
  "products",
  "pronunciation",
  "quakes",
  "questions",
  "recipes",
  "route",
  "showtimes",
  "sports",
  "tours",
  "trains",
  "translation",
  "videos",
  "watch",
  "weather",
];
const PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[\w+/]+=*$/u;

function isOptionalText(value: unknown) {
  return value === undefined || typeof value === "string";
}

function isPage(page: SitePage) {
  return (
    typeof page?.site === "string" &&
    (page.url === undefined || Boolean(normalizeWebUrl(page.url))) &&
    (page.openUrl === undefined || /^\/api\/open\?/u.test(String(page.openUrl)))
  );
}

/** The picture itself, or its address on this app. */
export function isPictureSource(address: unknown) {
  return PICTURE.test(String(address)) || isPictureAddress(String(address));
}

function isPicture({
  data,
  height,
  url,
  width,
}: NonNullable<InfoBox["picture"]>) {
  return (
    isPictureSource(data) &&
    width > 0 &&
    height > 0 &&
    (url === undefined || Boolean(normalizeWebUrl(url)))
  );
}

function areImageFacts({ height, image, picture, title, width }: ImageItem) {
  return (
    isPictureSource(picture) &&
    typeof title === "string" &&
    width > 0 &&
    height > 0 &&
    (image === undefined || Boolean(normalizeWebUrl(image)))
  );
}

/** The addresses of all pictures of a card; undefined if a list is missing. */
function picturesOf(card: AnswerCard): (string | undefined)[] | undefined {
  switch (card.kind) {
    case "sports":
      return (
        card.sections &&
        card.pictures?.map((picture) => String(picture?.address))
      );
    case "fares":
      return card.offers?.map((offer) => offer?.logo);
    case "route":
      return card.ways && [card.map?.data];
    case "quakes":
      return (
        card.quakes && [
          card.lead?.map?.data,
          ...card.quakes.map((quake) => quake?.map?.data),
        ]
      );
    case "flight":
      return card.legs && [];
    case "trains":
      return card.notes &&
        card.lists?.every(
          ({ facts, trips }) => Array.isArray(facts) && Array.isArray(trips),
        )
        ? [
            ...card.lists.map(({ source }) => source?.logo),
            ...(card.operators?.offers ?? []).map(({ logo }) => logo),
          ]
        : undefined;
    case "showtimes":
      return card.days?.every((day) => Array.isArray(day?.cinemas))
        ? []
        : undefined;
    case "gallery":
      return card.items?.map((item) => item?.picture);
    case "animals":
      return card.items?.every(({ sound }) => isSoundAddress(sound))
        ? card.items.map(({ picture }) => picture)
        : undefined;
    case "pronunciation":
      return card.ways?.every(
        ({ sound, syllables }) =>
          isSoundAddress(sound) && Array.isArray(syllables),
      )
        ? [card.picture]
        : undefined;
    case "events":
      return card.events?.flatMap((event) => [
        event?.picture,
        ...event.tickets.map((ticket) => ticket?.logo),
      ]);
    case "places":
      return (
        card.notes &&
        card.lists?.flatMap(({ map, places, source }) => [
          source?.logo,
          map?.data,
          ...places.map((place) => place?.picture),
        ])
      );
    case "questions":
      return card.questions?.every(({ text }) => typeof text === "string")
        ? []
        : undefined;
    case "news":
    case "posts":
    case "videos":
    case "clips":
      return card.items?.flatMap((item) => [item?.picture, item?.logo]);
    case "products":
    case "recipes":
    case "tours":
      return card.items?.every(({ facts }) => Array.isArray(facts))
        ? card.items.map(({ picture }) => picture)
        : undefined;
    case "links":
      return card.items?.every(({ facts }) => Array.isArray(facts))
        ? card.items.map(({ logo }) => logo)
        : undefined;
    case "jobs":
      return card.jobs?.every(
        ({ facts, notes }) => Array.isArray(facts) && Array.isArray(notes),
      )
        ? card.jobs.map(({ logo }) => logo)
        : undefined;
    case "price":
      return card.facts && card.related && [];
    case "images":
      return card.images?.every(areImageFacts)
        ? card.images.map(({ picture }) => picture)
        : undefined;
    case "watch":
      return card.services?.map((service) => service?.logo);
    case "episodes":
      return (
        card.seasons &&
        card.episodes?.flatMap((episode) => [
          episode?.picture,
          ...episode.services.map((service) => service?.logo),
        ])
      );
    default:
      return [];
  }
}

/** Goes through all pages with `visit`, which changes nothing. */
function areAllPages(visit: (check: (page: SitePage) => SitePage) => void) {
  let areFine = true;
  visit((page) => {
    areFine &&= isPage(page);
    return page;
  });
  return areFine;
}

/** Whether stored data is a card, with pictures and links that are ours. */
export function isAnswerCard(value: unknown): value is AnswerCard {
  const card = value as AnswerCard | null | undefined;
  if (!card || !CARD_KINDS.includes(card.kind)) return false;

  try {
    return (
      (picturesOf(card)?.every(
        (address) => address === undefined || isPictureSource(address),
      ) ??
        false) &&
      areAllPages((check) => mapCardPages(card, check))
    );
  } catch {
    // Something else is where a list should be.
    return false;
  }
}

function isOffer(offer: SiteOffer | undefined) {
  return (
    Boolean(offer) &&
    isOptionalText(offer?.terms) &&
    isOptionalText(offer?.price) &&
    (offer?.logo === undefined || isPictureSource(offer.logo))
  );
}

function isFact({ days, label, value }: InfoBoxFact) {
  return (
    typeof label === "string" &&
    value.every(
      (part) =>
        typeof part.text === "string" &&
        isOptionalText(part.query) &&
        isOptionalText(part.phone) &&
        isOptionalText(part.place),
    ) &&
    (days === undefined ||
      days.every(
        ({ name, notes, times }) =>
          typeof name === "string" &&
          Array.isArray(notes) &&
          Array.isArray(times),
      ))
  );
}

function isPictureItem({ name, note, picture, query }: PictureItem) {
  return (
    typeof name === "string" &&
    typeof query === "string" &&
    isOptionalText(note) &&
    (picture === undefined || isPictureSource(picture))
  );
}

function isBusyTimes({ days, today }: BusyTimes) {
  return (
    days[today] !== undefined &&
    days.every(({ hours }) =>
      hours.every(({ hour, level }) => Number.isInteger(hour) && level >= 0),
    )
  );
}

/** Whether stored data still has the shape and the links of an info box. */
export function isInfoBox(value: unknown): value is InfoBox {
  const box = value as InfoBox | null | undefined;
  if (typeof box?.title !== "string") return false;

  try {
    return (
      isOptionalText(box.subtitle) &&
      isOptionalText(box.description) &&
      isOptionalText(box.notice) &&
      (box.rating === undefined ||
        (typeof box.rating.value === "string" &&
          typeof box.rating.count === "string")) &&
      (box.picture === undefined || isPicture(box.picture)) &&
      box.facts.every(isFact) &&
      box.lists.every(
        ({ items, title }) =>
          typeof title === "string" && items.every(isPictureItem),
      ) &&
      box.links.every((link) => typeof link.label === "string") &&
      box.scores.every((score) => typeof score.value === "string") &&
      (box.busy === undefined || isBusyTimes(box.busy)) &&
      box.offers.every(
        ({ notes, offers, title }) =>
          isOptionalText(title) &&
          Array.isArray(notes) &&
          offers.every(isOffer),
      ) &&
      (box.words === undefined || typeof box.words.text === "string") &&
      box.quotes.every(
        ({ stars, text }) =>
          typeof stars === "string" && typeof text === "string",
      ) &&
      box.posts.every((post) => typeof post.text === "string") &&
      areAllPages((check) => mapInfoBoxPages(box, check))
    );
  } catch {
    // Something else is where a list should be.
    return false;
  }
}
