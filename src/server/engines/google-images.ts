// Reads the pictures that Google shows for many searches. The markup has
// three of them and keeps to itself what they lead to. The scripts have them
// all, with the page that each one is on.

import { toPictureAddress } from "../../features/search/lib/picture-address.ts";
import { normalizeWebUrl } from "../../features/search/lib/safe-url.ts";
import type { ImageItem } from "../../features/search/types.ts";
import { placeCard } from "./google-place.ts";
import { readList, readScriptString, toList } from "./google-scripts.ts";
import { shortText } from "./google-text.ts";
import { type Document, queryOne } from "./html.ts";
import type { EngineCard, EngineSitePage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardImages: "[data-iu]:has(#iur)",
  /** They stand among the other blocks, if they are not what is looked for. */
  cardImagesAside: "[data-rpos] [data-iu]",
};

/**
 * What a picture starts with: [0,"<id>",["<small version>",194,259],
 * ["<picture>",1173,1600],…,{"2000":[…],"2003":[…]}]
 */
const IMAGE = /\[\d,"[\w-]{14}",\["https:\/\/encrypted-tbn/gu;
/**
 * What Google does with explicit pictures unless the search says otherwise,
 * and whether this is one: ["IMAGE_RESULT",null,"BLUR",0,0,0,null,"<picture>"]
 */
const BLURRED =
  /\["IMAGE_RESULT",null,"BLUR",(?!0,0,0,)[^"[\]]*"((?:[^"\\]|\\.)*")\]/gu;
/** The part about the page: its address, its title and the name of its site. */
const PAGE = "2003";
const PAGE_ADDRESS = 2;
const PAGE_TITLE = 3;
const PAGE_SITE = 12;
/** Google has up to 34. */
const MAX_IMAGES = 24;
const MAX_TITLE = 200;
/** What comes before pictures that nobody has asked for. */
const MIN_RESULTS = 2;

const toText = (value: unknown) =>
  typeof value === "string" ? value : undefined;

function readPage(data: unknown[]): EngineSitePage | undefined {
  const details = data.find(
    (part): part is Record<string, unknown> =>
      typeof part === "object" && part !== null && PAGE in part,
  );
  const page = toList(details?.[PAGE]);
  const url = normalizeWebUrl(toText(page[PAGE_ADDRESS]));
  const title = shortText(toText(page[PAGE_TITLE]), MAX_TITLE);
  if (!url || !title) return undefined;

  return {
    site:
      shortText(toText(page[PAGE_SITE])) ??
      new URL(url).hostname.replace(/^www\./u, ""),
    result: { title, url },
  };
}

function readImage(data: unknown[]): ImageItem<EngineSitePage> | undefined {
  const [, , small, original] = data;
  const [image, height, width] = toList(original);
  const picture = toPictureAddress(toText(toList(small)[0]));
  const page = readPage(data);

  return page?.result && picture && Number(width) > 0 && Number(height) > 0
    ? {
        title: page.result.title,
        page,
        picture,
        image: normalizeWebUrl(toText(image)),
        width: Number(width),
        height: Number(height),
      }
    : undefined;
}

/** The addresses of the pictures that Google would only show blurred. */
function readBlurred(html: string) {
  return new Set(
    [...html.matchAll(BLURRED)].map(([, address = '"']) =>
      normalizeWebUrl(readScriptString(address, 0, '"')),
    ),
  );
}

/** Pictures of the subject of the search, from many sites. */
export function readGoogleImages(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors = { ...DEFAULTS, ...extra };
  const block = queryOne(document, selectors.cardImages);
  if (!block) return undefined;

  const blurred = readBlurred(html);
  const images = new Map<string, ImageItem<EngineSitePage>>();
  for (const { index } of html.matchAll(IMAGE)) {
    const image = readImage(toList(readList(html, index)));
    if (image && !blurred.has(image.image)) images.set(image.picture, image);
    if (images.size === MAX_IMAGES) break;
  }

  const { after } = placeCard(document, block, selectors);
  return images.size
    ? {
        kind: "images",
        images: [...images.values()],
        after: queryOne(document, selectors.cardImagesAside)
          ? Math.max(after ?? 0, MIN_RESULTS)
          : after,
      }
    : undefined;
}
