// Reads the people or things that Google shows with a picture each when they
// are the answer, for example a cast.

import { readGoogleQuery } from "./google-links.ts";
import { placeCard } from "./google-place.ts";
import { withHiddenParts } from "./google-scripts.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  elementAttr,
  elementText,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineCard } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardGallery: '[data-md="214"]:has(wp-grid-tile)',
  cardGalleryTitle: '[data-attrid="title"]',
  cardGalleryItem: "a[href]:has(wp-grid-tile)",
  cardGalleryName: ".mSasMb",
  cardGalleryNote: ".A0Cdmd",
  /** Other holidays, below the date of one. */
  cardSimilar: '[data-attrid="kc:/common:sideways"]:has([role="listitem"])',
  cardSimilarTitle: '[role="heading"]',
  cardSimilarItem: '[role="listitem"]:has(a[href])',
};

const MAX_ITEMS = 60;
/** One line of small pictures. */
const MAX_SIMILAR = 6;
/** They are of less use than the first results. */
const MIN_RESULTS = 3;

/** Undefined if the page has none. */
export function readGoogleGallery(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardGallery);
  const title = createReader(document)(selectors.cardGalleryTitle);
  if (!card || !title) return undefined;

  // The page shows two rows. The others are in its scripts, one by one.
  const items = withHiddenParts(card, html, MAX_ITEMS)
    .flatMap((part) => queryAll(part, selectors.cardGalleryItem))
    .slice(0, MAX_ITEMS)
    .flatMap((item) => {
      const read = createReader(item);
      const name = read(selectors.cardGalleryName);
      const query = readGoogleQuery(elementAttr(item, "href"));
      const image = queryOne(item, "img");
      return name && query
        ? [
            {
              name,
              note: read(selectors.cardGalleryNote),
              picture: readPicture(html, image),
              query,
            },
          ]
        : [];
    });

  return items.length ? { kind: "gallery", title, items } : undefined;
}

/** What others look for next, if there is no info box that has it. */
export function readGoogleSimilar(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardSimilar);
  const title = card && createReader(card)(selectors.cardSimilarTitle);
  if (!title) return undefined;

  const items = queryAll(card, selectors.cardSimilarItem)
    .slice(0, MAX_SIMILAR)
    .flatMap((item) => {
      const name = shortText(elementText(item));
      const link = queryOne(item, "a[href]");
      const query = readGoogleQuery(elementAttr(link, "href"));
      const image = queryOne(item, "img");
      return name && query
        ? [{ name, picture: readPicture(html, image), query }]
        : [];
    });
  const { after = 0 } = placeCard(document, card, extra);

  return items.length
    ? { kind: "gallery", title, items, after: Math.max(after, MIN_RESULTS) }
    : undefined;
}
