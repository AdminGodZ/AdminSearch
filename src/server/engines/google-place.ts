// Google puts many of its blocks between the results. The cards made of them
// stand at the same place here.

import { type Document, type Element, matches, queryAll } from "./html.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  /** What every block, and every group of results, has. */
  cardBlock: "#rso [data-rpos]",
  cardResult: "#rso a[href] h3",
};

/** How many results come before a card, or nothing if it is the first. */
export function placeCard(
  document: Document,
  block: Element,
  extra: Record<string, string> = {},
): { after?: number } {
  const selectors = { ...DEFAULTS, ...extra };
  let after = 0;

  // Both kinds come in the order of the page.
  for (const element of queryAll(
    document,
    `${selectors.cardBlock}, ${selectors.cardResult}`,
  )) {
    if (element === block) return after ? { after } : {};
    if (matches(element, selectors.cardResult)) after += 1;
  }

  // It is not among the results at all.
  return {};
}
