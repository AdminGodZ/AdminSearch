// Google puts many of its blocks between the results. The cards made of them
// stand at the same place here.

import {
  type Document,
  type Element,
  isElement,
  matches,
  queryAll,
  queryOne,
} from "./html.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardResults: "#rso",
  cardResult: "a[href] h3",
};

/** The closest part of the page around an item that fits the selector. */
export function findBlock(item: Element, selector: string) {
  let block = item.parent;
  while (block && !(isElement(block) && matches(block, selector))) {
    block = block.parent;
  }
  return block && isElement(block) ? block : undefined;
}

/** How many results come before a card, or nothing if it is the first. */
export function placeCard(
  document: Document,
  block: Element,
  extra: Record<string, string> = {},
): { after?: number } {
  const selectors = { ...DEFAULTS, ...extra };
  const list = queryOne(document, selectors.cardResults);
  if (!list) return {};

  const results = new Set(queryAll(list, selectors.cardResult));
  let after = 0;
  const isBefore = (element: Element): boolean => {
    if (element === block) return true;
    if (results.has(element)) after += 1;
    return element.children.some(
      (child) => isElement(child) && isBefore(child),
    );
  };

  // A card that is not among the results stands above them.
  return isBefore(list) && after ? { after } : {};
}
