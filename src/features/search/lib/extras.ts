import type { AnswerCard, InfoBox, InfoBoxPage } from "@/features/search/types";
import { normalizeWebUrl } from "./safe-url.ts";

const CARD_KINDS: AnswerCard["kind"][] = [
  "clock",
  "exchange",
  "fact",
  "price",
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

/** Whether stored data is a card. Cards have no links to be careful with. */
export function isAnswerCard(value: unknown): value is AnswerCard {
  const kind = (value as Partial<AnswerCard> | null | undefined)?.kind;
  return CARD_KINDS.some((known) => known === kind);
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
