// Reads the people or things that Google shows with a picture each when they
// are the answer, for example a cast.

import type { GalleryCard } from "../../features/search/types.ts";
import { readGoogleQuery } from "./google-links.ts";
import { withHiddenParts } from "./google-scripts.ts";
import { createReader } from "./google-text.ts";
import { type Document, elementAttr, queryAll, queryOne } from "./html.ts";
import { readPicture } from "./page-picture.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardGallery: '[data-md="214"]:has(wp-grid-tile)',
  cardGalleryTitle: '[data-attrid="title"]',
  cardGalleryItem: "a[href]:has(wp-grid-tile)",
  cardGalleryName: ".mSasMb",
  cardGalleryNote: ".A0Cdmd",
};

const MAX_ITEMS = 60;

/** Undefined if the page has none. */
export function readGoogleGallery(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): GalleryCard | undefined {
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
