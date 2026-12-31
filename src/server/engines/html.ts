// HTML helpers for engine parsers: htmlparser2 builds the DOM, css-select
// runs the configured selectors against it. Parsing a 100 KB result page
// takes a few milliseconds, well inside the per-query overhead budget.

import {
  selectAll as cssSelectAll,
  selectOne as cssSelectOne,
  is,
} from "css-select";
import {
  type AnyNode,
  type Document,
  DomHandler,
  type Element,
  isTag,
  isText,
} from "domhandler";
import { getAttributeValue, innerText } from "domutils";
import { Parser } from "htmlparser2";

import type { EngineSelectors, FieldSelector } from "./selectors.ts";
import type { EngineResult } from "./types.ts";

export type { AnyNode, Document, Element };
export { isTag as isElement, isText };

// css-select is generic over node types; these wrappers pin it to
// domhandler and return elements only.
function selectAll(selector: string, root: AnyNode | AnyNode[]): Element[] {
  return cssSelectAll<AnyNode, Element>(selector, root);
}

function selectOne(
  selector: string,
  root: AnyNode | AnyNode[],
): Element | null {
  return cssSelectOne<AnyNode, Element>(selector, root);
}

/**
 * Limits for one page. The parser and the selectors take time proportional
 * to elements times depth, on the thread that serves every request: without
 * limits a 100 KB page of nested result blocks blocked it for 20 seconds.
 * Real result pages have up to about 4,400 elements, 75 levels deep (Google).
 */
export const MAX_ELEMENTS = 10_000;
export const MAX_DEPTH = 192;

/**
 * Thrown by `parseHtml` instead of returning an empty or partial document:
 * adapters may read missing elements as an honest "no results".
 */
export class MarkupLimitError extends Error {
  constructor() {
    super("page markup is nested too deeply or has too many elements");
    this.name = "MarkupLimitError";
  }
}

class LimitedDomHandler extends DomHandler {
  #elements = 0;

  override onopentag(name: string, attribs: Record<string, string>) {
    this.#elements += 1;

    // The stack holds the document and the ancestors of this element.
    if (this.#elements > MAX_ELEMENTS || this.tagStack.length > MAX_DEPTH) {
      throw new MarkupLimitError();
    }

    super.onopentag(name, attribs);
  }
}

/** Parses a page; throws MarkupLimitError when it exceeds the limits. */
export function parseHtml(html: string): Document {
  const handler = new LimitedDomHandler();
  new Parser(handler, { decodeEntities: true }).end(html);
  return handler.root;
}

/** Ends the parser early; never leaves parseFirstElement. */
class ElementClosed extends Error {}

class FirstElementHandler extends LimitedDomHandler {
  override onclosetag() {
    super.onclosetag();
    if (this.tagStack.length === 1) throw new ElementClosed();
  }
}

/** Parses the element that `html` starts with and ignores what follows it. */
export function parseFirstElement(html: string): Element | undefined {
  const handler = new FirstElementHandler();

  try {
    new Parser(handler, { decodeEntities: true }).end(html);
  } catch (error) {
    if (!(error instanceof ElementClosed)) throw error;
  }

  return handler.root.children.find(isTag);
}

/** Share one read-only DOM across detection, parsing and pagination for a
 * single engine run. A retry replaces the previous body and its document. */
export function createPageParser() {
  let previous: { body: string; document: Document } | undefined;
  return (body: string) => {
    if (previous?.body !== body) {
      previous = { body, document: parseHtml(body) };
    }
    return previous.document;
  };
}

function toList(selector: string | string[]) {
  return Array.isArray(selector) ? selector : [selector];
}

export function normalizeText(value: string | undefined | null) {
  const normalized = (value ?? "").replace(/\s+/gu, " ").trim();
  return normalized || undefined;
}

export function queryAll(
  root: AnyNode | AnyNode[],
  selector: string | string[],
) {
  for (const candidate of toList(selector)) {
    const matches = selectAll(candidate, root);

    if (matches.length > 0) {
      return matches;
    }
  }

  return [];
}

export function queryOne(
  root: AnyNode | AnyNode[],
  selector: string | string[],
) {
  for (const candidate of toList(selector)) {
    const match = selectOne(candidate, root);

    if (match) {
      return match;
    }
  }

  return null;
}

/** Normalized text without `<style>` and `<script>`, which pages inline. */
export function elementText(node: AnyNode | null | undefined) {
  return node ? normalizeText(innerText(node)) : undefined;
}

/** The text of an element without the parts of it that match `hidden`. */
export function textWithout(
  element: Element | null | undefined,
  hidden: string,
) {
  let text = "";
  const visit = (node: AnyNode) => {
    if (isText(node)) text += node.data;
    else if (isTag(node) && !is(node, hidden)) {
      node.children.forEach(visit);
      text += " ";
    }
  };
  element?.children.forEach(visit);
  return normalizeText(text);
}

export function elementAttr(node: Element | null | undefined, name: string) {
  if (!node) {
    return undefined;
  }

  return normalizeText(getAttributeValue(node, name));
}

/** Reads one configured field, trying each fallback selector in order. */
export function readField(
  block: Element,
  field: FieldSelector | undefined,
): string | undefined {
  if (!field) {
    return undefined;
  }

  for (const selector of toList(field.selector)) {
    const element = selector === ":scope" ? block : selectOne(selector, block);

    if (!element) {
      continue;
    }

    const value = field.attr
      ? elementAttr(element, field.attr)
      : elementText(element);

    if (value) {
      return value;
    }
  }

  return undefined;
}

export function matches(element: Element, selector: string) {
  return is(element, selector);
}

export function matchesAny(document: AnyNode, selector?: string | string[]) {
  return selector ? queryOne(document, selector) !== null : false;
}

/** Field values as `readField` returns them: normalized, never empty. */
export type RawBlockResult = {
  block: Element;
  title?: string;
  url?: string;
  snippet?: string;
  date?: string;
};

/**
 * Applies a selector config to a page and returns the raw field values per
 * result block. Engine code then unwraps redirect URLs, filters ads, and
 * converts dates.
 */
export function extractResultBlocks(
  document: Document,
  selectors: EngineSelectors,
): RawBlockResult[] {
  const blocks = queryAll(document, selectors.result.container);
  const raw: RawBlockResult[] = [];

  for (const block of blocks) {
    if (
      selectors.result.exclude.some(
        (exclude) => is(block, exclude) || selectOne(exclude, block) !== null,
      )
    ) {
      continue;
    }

    raw.push({
      block,
      title: readField(block, selectors.result.title),
      url: readField(block, selectors.result.url),
      snippet: readField(block, selectors.result.snippet),
      date: readField(block, selectors.result.date),
    });
  }

  return raw;
}

export function extractSuggestions(
  document: Document,
  selectors: EngineSelectors,
): string[] {
  const field = selectors.suggestions;

  if (!field) {
    return [];
  }

  const seen = new Set<string>();

  for (const selector of toList(field.selector)) {
    for (const element of selectAll(selector, document)) {
      const value = field.attr
        ? elementAttr(element, field.attr)
        : elementText(element);

      if (value) {
        seen.add(value);
      }
    }

    if (seen.size > 0) {
      break;
    }
  }

  return [...seen];
}

/**
 * Keeps only http(s) results with a title, deduplicated by exact URL. Hidden
 * ones are told apart by their link: their URL may be no more than a site.
 */
export function finalizeResults(results: EngineResult[]): EngineResult[] {
  const seen = new Set<string>();
  const output: EngineResult[] = [];

  for (const result of results) {
    let parsed: URL;

    try {
      parsed = new URL(result.url);
    } catch {
      continue;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      continue;
    }

    const id = result.hidden?.link ?? parsed.href;

    if (!result.title || seen.has(id)) {
      continue;
    }

    seen.add(id);
    output.push({ ...result, url: parsed.href });
  }

  return output;
}
