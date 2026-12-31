import { clampText } from "./fields.ts";
import { type Document, type Element, elementText, queryOne } from "./html.ts";

const MAX_TEXT = 80;

/** A text for a card: short, and with the same dots everywhere. */
export function shortText(text: string | undefined, max = MAX_TEXT) {
  const tidy = text
    // Marks around a text whose direction is unknown, and for what is no text.
    ?.replace(/[\u200E\u200F\u2066-\u2069\uFFFC]/gu, "")
    .replace(/\s+/gu, " ")
    .replace(/ ?· ?/gu, " · ")
    .trim();
  return tidy ? clampText(tidy, max) : undefined;
}

/** Reads the text of the first match for a selector in one part of a page. */
export function createReader(parent: Document | Element) {
  return (selector: string, max?: number) =>
    shortText(elementText(queryOne(parent, selector)), max);
}

/** Makes "Live" of "LIVE" and "50% off" of "50% OFF". */
export function calmText(text: string | undefined) {
  return text && /\p{L}{3}/u.test(text) && text === text.toUpperCase()
    ? text.toLowerCase().replace(/^\p{L}/u, (letter) => letter.toUpperCase())
    : text;
}

/** Makes "from 6h 35 Min." of "from 6h, 35 Min.". */
export function tidyDuration(duration: string | undefined) {
  return duration?.replace(/,/gu, "");
}
