import type { AnswerCard, InfoBox, SitePage } from "@/features/search/types";
import { isPictureAddress } from "./picture-address.ts";
import { normalizeWebUrl } from "./safe-url.ts";
import { mapCardPages, mapInfoBoxPages } from "./site-pages.ts";

const CARD_KINDS: AnswerCard["kind"][] = [
  "clock",
  "episodes",
  "events",
  "exchange",
  "fact",
  "fares",
  "flight",
  "gallery",
  "price",
  "quakes",
  "route",
  "showtimes",
  "sports",
  "trains",
  "translation",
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

function isPicture({
  data,
  height,
  url,
  width,
}: NonNullable<InfoBox["picture"]>) {
  return (
    PICTURE.test(String(data)) &&
    width > 0 &&
    height > 0 &&
    (url === undefined || Boolean(normalizeWebUrl(url)))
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
      return card.trips && [];
    case "showtimes":
      return card.days?.every((day) => Array.isArray(day?.cinemas))
        ? []
        : undefined;
    case "gallery":
      return card.items?.map((item) => item?.picture);
    case "events":
      return card.events?.flatMap((event) => [
        event?.picture,
        ...event.tickets.map((ticket) => ticket?.logo),
      ]);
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
        (address) =>
          address === undefined ||
          PICTURE.test(address) ||
          isPictureAddress(address),
      ) ??
        false) &&
      areAllPages((check) => mapCardPages(card, check))
    );
  } catch {
    // Something else is where a list should be.
    return false;
  }
}

/** Whether stored data still has the shape and the links of an info box. */
export function isInfoBox(value: unknown): value is InfoBox {
  const box = value as InfoBox | null | undefined;
  return (
    typeof box?.title === "string" &&
    isOptionalText(box.subtitle) &&
    isOptionalText(box.description) &&
    (box.rating === undefined ||
      (typeof box.rating?.value === "string" &&
        typeof box.rating.count === "string")) &&
    (box.picture === undefined || (!!box.picture && isPicture(box.picture))) &&
    Array.isArray(box.facts) &&
    box.facts.every(
      (fact) =>
        typeof fact?.label === "string" &&
        Array.isArray(fact.value) &&
        fact.value.every(
          (part) =>
            typeof part?.text === "string" &&
            isOptionalText(part.query) &&
            isOptionalText(part.phone),
        ),
    ) &&
    Array.isArray(box.scores) &&
    box.scores.every((score) => typeof score?.value === "string") &&
    Array.isArray(box.services) &&
    box.services.every(
      (service) =>
        Boolean(service) &&
        isOptionalText(service.terms) &&
        (service.logo === undefined ||
          PICTURE.test(service.logo) ||
          isPictureAddress(service.logo)),
    ) &&
    Array.isArray(box.profiles) &&
    areAllPages((check) => mapInfoBoxPages(box, check))
  );
}
