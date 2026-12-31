import type { AnswerCard, InfoBox, InfoBoxPage } from "@/features/search/types";
import { isBadgeAddress } from "./badge-address.ts";
import { normalizeWebUrl } from "./safe-url.ts";

const CARD_KINDS: AnswerCard["kind"][] = [
  "clock",
  "exchange",
  "fact",
  "fares",
  "flight",
  "price",
  "quakes",
  "route",
  "sports",
  "trains",
  "translation",
  "weather",
];
const PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[\w+/]+=*$/u;

function isOptionalText(value: unknown) {
  return value === undefined || typeof value === "string";
}

function isPage(page: InfoBoxPage) {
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
    default:
      return [];
  }
}

/** Whether stored data is a card. Cards have pictures, but no links. */
export function isAnswerCard(value: unknown): value is AnswerCard {
  const card = value as AnswerCard | null | undefined;
  if (!card || !CARD_KINDS.includes(card.kind)) return false;

  try {
    return (
      picturesOf(card)?.every(
        (address) =>
          address === undefined ||
          PICTURE.test(address) ||
          (card.kind === "sports" && isBadgeAddress(address)),
      ) ?? false
    );
  } catch {
    // Something else is where a list should be.
    return false;
  }
}

/** Whether stored data still has the shape and the links of an info box. */
export function isInfoBox(value: unknown): value is InfoBox {
  const box = value as Partial<InfoBox> | null | undefined;
  return (
    typeof box?.title === "string" &&
    isOptionalText(box.subtitle) &&
    isOptionalText(box.description) &&
    (box.rating === undefined ||
      (typeof box.rating?.value === "string" &&
        typeof box.rating.count === "string")) &&
    (box.source === undefined || isPage(box.source)) &&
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
    Array.isArray(box.profiles) &&
    box.profiles.every(isPage)
  );
}
