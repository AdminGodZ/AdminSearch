// What the lists of places have in common, whichever way Google shows them.

import { toPictureAddress } from "../../features/search/lib/picture-address.ts";
import type { InfoBoxPicture, PlaceItem } from "../../features/search/types.ts";
import { webUrl } from "./fields.ts";
import { readList, toList } from "./google-scripts.ts";
import type { Element } from "./html.ts";
import { readPagePicture, readPictureAddress } from "./page-picture.ts";

const MAP_SIZE = { width: 550, height: 616 };
const MAX_POSITIONS = 100;
/** As scripts write them: "/g/11ng6v6bt1",null,[473729903,85436294] */
const POSITION = /"(\/[gm]\/\w{3,20})\\*",null,\[(-?\d{1,10}),(-?\d{1,10})\]/gu;
/** The same in the EU: ["4,3/5",[52.5246,13.4138],"Hofbräu Wirtshaus Berlin" */
const KNOWN_PLACE =
  /\[(?:null|"[^"\\]{1,40}"),\[-?\d{1,3}\.\d{1,20},-?\d{1,3}\.\d{1,20}\],"/gu;
const MAX_KNOWN_PLACES = 200;
/** Between the starts of the two lists about a place. */
const MAX_DETAILS = 6_000;
/** Twice as many points as it is shown with, for sharp screens. */
const PHOTO_SIZE = "w160-h160-p-k-no";
/** The size of the maps that are only an address in the EU. */
const WIDE_MAP_SIZE = { width: 652, height: 200 };

type Position = PlaceItem["position"];

export function toPosition(lat: number, lng: number): Position {
  // Both are 0 if there is no shop that people can go to.
  return lat && lng && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng }
    : undefined;
}

/** Where places are, by their ids, in ten millionths of a degree. */
export function readPositions(html: string) {
  const positions = new Map<string, Position>();

  for (const [, id = "", ...numbers] of html.matchAll(POSITION)) {
    // Below zero, some are written as if they were very large.
    const [lat = 0, lng = 0] = numbers.map((value) => Number(value) | 0);
    positions.set(id, toPosition(lat / 1e7, lng / 1e7));
    if (positions.size >= MAX_POSITIONS) break;
  }

  return positions;
}

/** What the scripts of a page know about a place. */
export type KnownPlace = {
  position?: Position;
  /** Its own website. */
  url?: string;
  rating?: PlaceItem["rating"];
  picture?: string;
};

/** "4,8/5", and how many people said so: "(2511)" */
function readScriptRating(value: unknown): PlaceItem["rating"] {
  const [score, , , count] = toList(value);
  const stars = /^([1-5](?:[.,]\d)?)\/5$/u.exec(String(score))?.[1];
  return stars && typeof count === "string"
    ? { value: stars, count: count.replace(/[()]/gu, "") }
    : undefined;
}

/** Somebody's photo, as small as a list needs it. */
function readScriptPhoto(value: unknown) {
  const [source, size] = typeof value === "string" ? value.split("=") : [];
  return size && toPictureAddress(`${source}=${PHOTO_SIZE}`);
}

/**
 * What the scripts of a page in the EU have about places, by their names: two
 * lists for each, [lead, [lat, lng], name, [… link]] and [name, , photo,
 * rating]. Google's own link stands there if the place is on its list.
 */
export function readKnownPlaces(html: string) {
  const places = new Map<string, KnownPlace>();
  let count = 0;

  for (const { index } of html.matchAll(KNOWN_PLACE)) {
    count += 1;
    if (count > MAX_KNOWN_PLACES) break;

    const [, position, name, details] = toList(readList(html, index));
    if (typeof name !== "string") continue;

    const [lat, lng] = toList(position).map(Number);
    const link = String(toList(toList(details).at(-1)).at(-1) ?? "");
    const next = html.indexOf(`],[${JSON.stringify(name)},`, index);
    const [, , photo, rating] =
      next < 0 || next - index > MAX_DETAILS
        ? []
        : toList(readList(html, next + 2));
    const isListed = link.startsWith("/");
    const key = tidyName(name);
    const known = places.get(key);

    places.set(key, {
      position: known?.position ?? toPosition(lat ?? 0, lng ?? 0),
      url: known?.url ?? (isListed ? undefined : webUrl(link)?.href),
      rating:
        known?.rating ?? (isListed ? readScriptRating(rating) : undefined),
      picture: known?.picture ?? (readScriptPhoto(photo) || undefined),
    });
  }

  return places;
}

/** The name as an element has it, which is where to look it up. */
export function tidyName(name: string) {
  return name.replace(/\s+/gu, " ").trim();
}

/** A map next to a list is only an address, which has no size. */
export function readMap(
  html: string,
  image: Element | null,
): InfoBoxPicture | undefined {
  const map = readPagePicture(html, image?.attribs.id);
  if (map) return map;

  const tall = toPictureAddress(image?.attribs["data-bsrc"]);
  if (tall) return { data: tall, ...MAP_SIZE };

  const wide = toPictureAddress(readPictureAddress(html, image));
  return wide ? { data: wide, ...WIDE_MAP_SIZE } : undefined;
}

export function toPhone(text: string): PlaceItem["phone"] {
  return { text, number: text.replace(/[^\d+]/gu, "") };
}

/** A search for a place, with where it is unless the name says so. */
export function toQuery(name: string, place: string | undefined) {
  return !place || name.toLowerCase().includes(place.toLowerCase())
    ? name
    : `${name} ${place}`;
}
