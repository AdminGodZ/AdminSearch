// Reads where the subject of an info box can be listened to or read: the
// music services of an artist, the shops and libraries that have a book.

import type { SiteOffer } from "../../features/search/types.ts";
import { readSitePage } from "./google-links.ts";
import { createReader } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  isElement,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineInfoBox, EngineSitePage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  infoOffers:
    '[data-attrid^="action:listen"], [data-attrid="kc:/book/book:get book actions"]',
  infoOffer: "a.JkUS4b[href], .Or3QGf a[href]",
  infoOfferName: ".i3LlFf, .ZhosBf, .XxL8Oc",
  infoOfferTerms: ".oYQBg",
};

const MAX_OFFERS = 10;
/** "$5.99" or "CHF 7.50", but not "2 months free". */
const PRICE =
  /^(?:\p{Lu}{3}\s?|\p{Sc}\s?)?\d[\d.,'’]*(?:\s?\p{Lu}{3}|\s?\p{Sc})?$/u;

type Offers = EngineInfoBox["offers"];

/** Sets the price apart from "$5.99 · ebook". */
function splitTerms(text: string | undefined) {
  const [first = "", ...others] = text?.split(/\s*·\s*/u) ?? [];
  return PRICE.test(first) && /\p{Sc}|\p{Lu}/u.test(first)
    ? { price: first, terms: others.join(" · ") || undefined }
    : { terms: text };
}

/** "Listen" of data-attrid="lab/cluster/content/Listen" around a list. */
function readPartName(list: Element) {
  for (let node = list.parent; node && isElement(node); node = node.parent) {
    const name = /^lab\/cluster\/content\/([^/]+)$/u.exec(
      node.attribs["data-attrid"] ?? "",
    )?.[1];
    if (name) return name;
  }
  return undefined;
}

/** `readHeading` finds the words that stand before a list. */
export function readGoogleBoxOffers(
  document: Document,
  html: string,
  title: string,
  readHeading: (list: Element) => string,
  extra: Record<string, string> = {},
): Offers {
  const selectors = { ...DEFAULTS, ...extra };

  return queryAll(document, selectors.infoOffers).flatMap((list) => {
    const sites = new Set<string>();
    const offers = queryAll(list, selectors.infoOffer)
      .flatMap((link): SiteOffer<EngineSitePage>[] => {
        const read = createReader(link);
        const site = read(selectors.infoOfferName);
        if (!site || sites.has(site)) return [];
        sites.add(site);

        return [
          {
            page: readSitePage(site, elementAttr(link, "href"), title),
            ...splitTerms(read(selectors.infoOfferTerms)),
            logo: readPicture(html, queryOne(link, "img")),
          },
        ];
      })
      .slice(0, MAX_OFFERS);
    const name = readPartName(list) ?? readHeading(list);
    return name && offers.length ? [{ title: name, notes: [], offers }] : [];
  });
}
