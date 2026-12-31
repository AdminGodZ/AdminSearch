// Google's pages keep parts in their scripts that a visitor sees only after a
// click, or a moment later: markup as a string, for an element that is empty
// until then.

import { type Document, type Element, parseHtml, queryAll } from "./html.ts";

const ESCAPES: Record<string, string> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
};

/** Real ones have up to 4,000 characters. */
const MAX_STRING = 20_000;
/** In one element. */
const MAX_PARTS = 24;
/** The busy times of a week have about 20,000. */
const MAX_LIST = 40_000;

/** Reads the string that a script starts at `start`, up to its quote. */
export function readScriptString(text: string, start: number, quote = "'") {
  let end = start;

  while (end < text.length && text[end] !== quote) {
    end += text[end] === "\\" ? 2 : 1;
  }

  // Cut off: the page is still loading.
  if (end >= text.length) return undefined;

  return text
    .slice(start, end)
    .replace(
      /\\(?:x([\da-f]{2})|u([\da-f]{4})|([\s\S]))/giu,
      (_, hex?: string, unicode?: string, character = "") =>
        hex || unicode
          ? String.fromCharCode(Number.parseInt(hex ?? unicode ?? "", 16))
          : (ESCAPES[character] ?? character),
    );
}

/** The markup that a script has for the element with this id. */
export function readHiddenPart(html: string, id: string | undefined) {
  if (!id || !/^[\w-]{1,100}$/u.test(id)) return undefined;

  const call = `{id:'${id}'},function(){jsl.dh(this.id,"`;
  const position = html.indexOf(call);
  return position < 0
    ? undefined
    : readScriptString(html, position + call.length, '"');
}

/** An element and what scripts put into the empty ones in it on a click. */
export function withHiddenParts(
  element: Document | Element,
  html: string,
  max = 6,
): (Document | Element)[] {
  const hidden = queryAll(element, "div[id]:empty")
    .slice(0, max)
    .flatMap(({ attribs }) => readHiddenPart(html, attribs.id) ?? []);
  return [element, ...hidden.map((markup) => parseHtml(markup))];
}

/** How deep parts of a page are inside each other. */
const MAX_DEPTH = 4;

/**
 * An element with everything that scripts put into it, also into what comes
 * only with another such part.
 */
export function withAllHiddenParts(
  element: Document | Element,
  html: string,
  depth = MAX_DEPTH,
): (Document | Element)[] {
  if (!depth) return [element];
  const [, ...hidden] = withHiddenParts(element, html, MAX_PARTS);
  return [
    element,
    ...hidden.flatMap((part) => withAllHiddenParts(part, html, depth - 1)),
  ];
}

/**
 * The rest of the strings that have `mark` in them, from there on. Only the
 * first `max` marks count, and strings that are not too long.
 */
export function readStringsFrom(html: string, mark: string, max: number) {
  const strings: string[] = [];
  let position = html.indexOf(mark);

  for (let count = 0; position >= 0 && count < max; count += 1) {
    const string = readScriptString(
      html.slice(position, position + MAX_STRING),
      0,
      '"',
    );
    if (string !== undefined) strings.push(string);
    position = html.indexOf(mark, position + mark.length);
  }

  return strings;
}

/** The list that starts at `start` in a script, or undefined. */
export function readList(html: string, start: number): unknown {
  const text = html.slice(start, start + MAX_LIST);
  let depth = 0;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      index += 1;
      while (index < text.length && text[index] !== '"') {
        index += text[index] === "\\" ? 2 : 1;
      }
    } else if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;
      if (!depth) {
        try {
          return JSON.parse(text.slice(0, index + 1));
        } catch {
          return undefined;
        }
      }
    }
  }

  return undefined;
}

/** The same value if it is a list, else an empty one. */
export function toList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
