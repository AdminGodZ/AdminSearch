// Reads what Google lists to buy, to cook and to do. Of a product it only
// names the shops: a click on one opens more on Google itself.

import type { ListingCard, ListingItem } from "../../features/search/types.ts";
import { readSitePage } from "./google-links.ts";
import { findBlock, placeCard } from "./google-place.ts";
import { calmText, createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineCard, EngineSitePage } from "./types.ts";

type Item = ListingItem<EngineSitePage>;
type Kind = ListingCard["kind"];

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  /** Every block between the results. Advertisements are not in one. */
  cardListBlock: "[data-rpos], #rso > .MjjYud",
  cardProduct: ".MtXiu",
  cardProductTitle: ".gkQHve",
  cardProductPicture: ".nGT6qb",
  cardProductShop: ".WJMUdc",
  cardProductPrice: ".lmQWe",
  cardProductOldPrice: ".Y1xxFf",
  /** "Usually $79", "$4.05/ct", "Pre-owned", "Free delivery by Sat" */
  cardProductFact: ".DoCHT:not(.Y1xxFf), .W0uRhb, .ybnj7e",
  /** For example "50% OFF". */
  cardProductBadge: ".YOpUbb",
  cardRecipe: "g-inner-card a.a-no-hover-decoration",
  cardRecipeTitle: ".LviCwe",
  cardRecipeSite: ".KuNgxf",
  /** How long it takes. */
  cardRecipeFact: ".z8gr9e",
  cardRecipeIngredients: ".LDr9cf",
  cardTour: "a.e8hkHf",
  cardTourTitle: ".hW52We",
  cardTourPrice: ".OWYNPe",
  /** "2h" and, as the last one, who offers it. */
  cardTourFact: ".DNMpRe > span",
  cardListPicture: ".uhHOwf img",
  cardListRating: ".yi40Hd, travel-reviews > span > span:first-child",
  cardListRatingCount: ".RDApEe, travel-reviews > span > span:last-child",
};

/** The page has all their pictures in it, up to 15 KB each. */
const MAX_ITEMS = 12;
const MAX_TITLE = 200;
const MAX_FACTS = 4;
/** What there is to buy or to do is rarely what somebody searched for. */
const MIN_RESULTS = 2;

type Selectors = typeof DEFAULTS;
type ItemReader = (
  item: Element,
  selectors: Selectors,
) => { site?: string } & Partial<Item>;

function readTexts(item: Element, selector: string) {
  return queryAll(item, selector).flatMap(
    (element) => shortText(elementText(element)) ?? [],
  );
}

function readProduct(item: Element, selectors: Selectors) {
  const read = createReader(item);
  return {
    title: read(selectors.cardProductTitle, MAX_TITLE),
    site: read(selectors.cardProductShop),
    price: read(selectors.cardProductPrice),
    oldPrice: read(selectors.cardProductOldPrice),
    badge: calmText(read(selectors.cardProductBadge)),
    facts: readTexts(item, selectors.cardProductFact),
  };
}

function readRecipe(item: Element, selectors: Selectors) {
  const read = createReader(item);
  return {
    title: read(selectors.cardRecipeTitle, MAX_TITLE),
    site: read(selectors.cardRecipeSite),
    facts: readTexts(item, selectors.cardRecipeFact),
    ingredients: read(selectors.cardRecipeIngredients, MAX_TITLE),
  };
}

function readTour(item: Element, selectors: Selectors) {
  const read = createReader(item);
  const facts = readTexts(item, selectors.cardTourFact).filter(
    (fact) => fact !== "·",
  );
  return {
    title: read(selectors.cardTourTitle, MAX_TITLE),
    site: facts.pop(),
    price: read(selectors.cardTourPrice),
    facts,
  };
}

function readRating(item: Element, selectors: Selectors): Item["rating"] {
  const read = createReader(item);
  const value = read(selectors.cardListRating);
  return value
    ? {
        value,
        count: read(selectors.cardListRatingCount)?.replace(/^\(|\)$/gu, ""),
      }
    : undefined;
}

/** All items of a sort. Google often has several blocks with the same ones. */
function readList(
  document: Document,
  html: string,
  selectors: Selectors,
  kind: Kind,
  itemSelector: string,
  read: ItemReader,
): EngineCard | undefined {
  const items = new Map<string, Item>();
  let first: Element | undefined;

  for (const element of queryAll(document, itemSelector)) {
    const block = findBlock(element, selectors.cardListBlock);
    const { facts = [], site, title, ...item } = read(element, selectors);
    const key = `${title} ${site}`;
    if (!block || !title || !site || items.has(key)) continue;
    if (items.size === MAX_ITEMS) break;

    const picture = [selectors.cardProductPicture, selectors.cardListPicture]
      .map((selector) => queryOne(element, selector))
      .find(Boolean);
    first ??= block;
    items.set(key, {
      ...item,
      title,
      page: readSitePage(site, elementAttr(element, "href"), title),
      picture: readPicture(html, picture ?? null),
      rating: readRating(element, selectors),
      facts: facts.slice(0, MAX_FACTS),
    });
  }

  if (!first) return undefined;

  const { after = 0 } = placeCard(document, first, selectors);
  return {
    kind,
    items: [...items.values()],
    after: kind === "recipes" ? after : Math.max(after, MIN_RESULTS),
  };
}

/** What there is to buy, to cook and to do. */
export function readGoogleListings(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard[] {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const readAll = (kind: Kind, itemSelector: string, read: ItemReader) =>
    readList(document, html, selectors, kind, itemSelector, read);

  return [
    readAll("recipes", selectors.cardRecipe, readRecipe),
    readAll("products", selectors.cardProduct, readProduct),
    readAll("tours", selectors.cardTour, readTour),
  ].filter((card) => card !== undefined);
}
