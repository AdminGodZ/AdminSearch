// Reads the answer that Google's AI writes above the results of many searches
// ("AI Overview"). google-answer-markup.ts puts its markup together.
//
// Nothing of that markup reaches the visitor. The answer becomes plain blocks
// of text (AnswerBlock), and its sources become results like all others, whose
// address Google hides in the same way (see google-links.ts).

import { toSoundAddress } from "../../features/search/lib/sound-address.ts";
import type { AnswerBlock, AnswerSpan } from "../../features/search/types.ts";
import { clampText, webUrl } from "./fields.ts";
import { readFormula } from "./formula.ts";
import {
  completePageAnswer,
  createAnswerStream,
} from "./google-answer-markup.ts";
import { readGoogleLink } from "./google-links.ts";
import { createReader } from "./google-text.ts";
import {
  type AnyNode,
  type Element,
  elementAttr,
  isElement,
  isText,
  matches,
  parseFirstElement,
  queryAll,
  queryOne,
} from "./html.ts";
import type { EngineAnswer, EngineHttpRequest, EngineResult } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  /** In a page that has the answer, and where that begins. */
  answerMarker: 'data-subtree="aimc"',
  /** The text of the answer, without the list of its sources next to it. */
  answerBody: '[data-container-id="main-col"]',
  /** Code with its language above and buttons below. */
  answerCode: ".aiModeUiCodeBlock__Container",
  /** The word that is explained, and how it is spoken. */
  answerWord: ".ZZKfne",
  answerWordText: ".st0Ipe",
  answerWordPhonetic: ".ohUzqc",
  answerWordSound: "audio source",
  /** The offer to go on chatting at the end, which only works on Google. */
  answerInvitation: ".AHmQrc",
  /** In a page that asks for the answer itself once it is open. */
  laterAnswerMarker: 'data-async-type="folsrch"',
  laterAnswerPath: "/async/folsrch",
};

/** Far more than Google writes; only a changed page would reach it. */
const MAX_BLOCKS = 200;
const MAX_TEXT = 30_000;
const MAX_SOURCES = 40;
const MAX_TITLE = 200;
const MAX_SITE_NAME = 60;

/** Never part of the text: programs, controls, and what nobody can see. */
const HIDDEN_TAGS = new Set([
  "audio",
  "button",
  "canvas",
  "iframe",
  "img",
  "input",
  "noscript",
  "script",
  "select",
  "style",
  "svg",
  "template",
  "textarea",
  "video",
]);
const HIDDEN_ROLES = new Set(["alert", "dialog", "list"]);
/** Start a new line. Everything else continues the one they are in. */
const BLOCK_TAGS = new Set(["article", "blockquote", "div", "p", "section"]);

type TextSpan = Extract<AnswerSpan, { text: string }>;
type Format = Omit<TextSpan, "text">;

const ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};

/** The data in a comment: Google keeps the state of its page there. */
function readCommentData(node: AnyNode): unknown {
  if (node.type !== "comment" || !node.data.includes("http")) return undefined;

  const data = node.data
    .slice(node.data.indexOf("["))
    .replace(/&(?:#(\d{1,6})|(\w{2,4}));/gu, (entity, code, name) =>
      code ? String.fromCodePoint(Number(code)) : (ENTITIES[name] ?? entity),
    );

  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

function hasStyle(element: Element, name: string, value: string) {
  return (element.attribs.style ?? "")
    .replace(/\s/gu, "")
    .includes(`${name}:${value}`);
}

function isHidden(element: Element) {
  const { attribs, name } = element;
  return (
    HIDDEN_TAGS.has(name) ||
    HIDDEN_ROLES.has(attribs.role ?? "") ||
    // A term with an explanation on click is a button too, but in a span.
    (attribs.role === "button" && name !== "span") ||
    attribs["aria-hidden"] === "true" ||
    // What Google leaves out when the answer is copied: videos and rows of
    // pictures between the paragraphs, and messages of the page.
    "data-ignore-copy" in attribs ||
    isTool(element) ||
    "hidden" in attribs ||
    // Read out by screen readers, such as "Highlight start".
    "data-rfsp" in attribs ||
    hasStyle(element, "display", "none") ||
    // An exchange rate with its chart: it only works with its controls.
    ("data-animation-atomic" in attribs &&
      queryOne(element, "button, svg, canvas, input") !== null)
  );
}

/** A program that Google wrote for this answer. The page still loads it. */
function isTool({ attribs }: Element) {
  return attribs["aria-busy"] === "true";
}

/**
 * The sources of an answer. A source is known by its link; Google repeats it
 * wherever it refers to the source.
 */
function createSources() {
  const sources: EngineResult[] = [];
  const byLink = new Map<string, number>();
  const byCitation = new Map<string, Set<number>>();

  /** Without `isTitle`, `title` stands in until the title is known. */
  const add = (
    href: string,
    title: string,
    site: string | undefined,
    {
      isTitle = false,
      siteName,
    }: { isTitle?: boolean; siteName?: string } = {},
  ) => {
    const link = readGoogleLink(href);
    if (!link) return undefined;

    const id = "url" in link ? link.url : link.link;
    const known = byLink.get(id);

    if (known !== undefined) {
      const source = sources[known];
      if (source && title && isTitle) source.title = title;
      if (source && siteName) source.source = siteName;
      return known;
    }

    const url = "url" in link ? link.url : webUrl(site)?.href;
    if (!url || !title || sources.length >= MAX_SOURCES) return undefined;

    byLink.set(id, sources.length);
    sources.push({
      title,
      url,
      ...(siteName ? { source: siteName } : {}),
      ...("url" in link ? {} : { hidden: link }),
    });
    return sources.length - 1;
  };

  /** Collects what looks like a source anywhere in the data of a comment. */
  const collect = (data: unknown, citation?: string) => {
    if (!Array.isArray(data)) return;

    const [first] = data;
    const id =
      typeof first === "string" && /^[\da-f]{8}-[\da-f-]{27}$/u.test(first)
        ? first
        : undefined;
    // [title, snippet, icon, site, [name], link, …]
    const isSource =
      !id && typeof first === "string" && /^https?:\/\//u.test(data[3]);
    // [citation, null, null, 0, icon, name, number of sources, link, …]
    const [title, site, link, siteName] = isSource
      ? [first, data[3], data[5], data[4]?.[0]]
      : id && typeof data[5] === "string"
        ? [data[5], siteOfIcon(data[4]), data[7], data[5]]
        : [];

    if (typeof title === "string" && typeof link === "string") {
      const index = add(link, clampText(title.trim(), MAX_TITLE), site, {
        isTitle: isSource,
        siteName:
          typeof siteName === "string" && siteName.trim()
            ? clampText(
                // "National Weather Service (.gov)"
                siteName.replace(/\s*\(\.\w+\)\s*$/u, "").trim(),
                MAX_SITE_NAME,
              )
            : undefined,
      });
      const cited = id ?? citation;

      if (index !== undefined && cited) {
        byCitation.set(cited, (byCitation.get(cited) ?? new Set()).add(index));
      }
      return;
    }

    for (const item of data) collect(item, id ?? citation);
  };

  return {
    list: sources,
    add,
    collect,
    citedBy: (citation: string) => [...(byCitation.get(citation) ?? [])],
  };
}

/** Google's icon service gets the site as a parameter. */
function siteOfIcon(value: unknown) {
  return typeof value === "string"
    ? (/faviconV2\?url=(https?:\/\/[^&"\\]+)/u.exec(value)?.[1] ?? undefined)
    : undefined;
}

/** The id of a badge that names the sources of the text before it. */
function readCitation(element: Element) {
  return /\|([\da-f]{8}-[\da-f-]{27})-\|/u.exec(
    element.attribs["data-suuid"] ?? "",
  )?.[1];
}

function readMath(element: Element): AnswerSpan[] {
  const latex = (
    element.attribs["data-xpm-latex"] ??
    queryOne(element, "[data-xpm-latex]")?.attribs["data-xpm-latex"] ??
    ""
  ).trim();
  const math = readFormula(latex);

  if (!math) return latex ? [{ text: latex, code: true }] : [];

  const isBlock = element.attribs["data-xpm-math-type"] === "block";
  return [{ math, latex, ...(isBlock ? { block: true } : {}) }];
}

/** The text of an element as it is, up to the element `end` within it. */
function readPlain(node: AnyNode, end?: Element) {
  let text = "";
  const visit = (current: AnyNode): boolean => {
    if (current === end) return false;
    if (isText(current)) text += current.data;
    if (!isElement(current) || HIDDEN_TAGS.has(current.name)) return true;
    if (current.name === "br") text += "\n";
    return current.children.every(visit);
  };
  visit(node);
  return text;
}

const formats = ["bold", "italic", "code", "mark", "link"] as const;

/** Joins spans of the same format and removes space that nobody sees. */
function tidySpans(spans: AnswerSpan[]) {
  const tidy: AnswerSpan[] = [];

  for (const span of spans) {
    if (!("text" in span)) {
      tidy.push(span);
      continue;
    }

    const last = tidy.at(-1);
    let text = span.text
      // Invisible characters that keep a badge on the line of its text.
      .replace(/[\u200b\u2060\ufeff]/gu, "")
      .replace(/\s+/gu, " ");

    if (!last || ("text" in last && last.text.endsWith(" "))) {
      text = text.trimStart();
    }

    if (!text) continue;

    if (
      last &&
      "text" in last &&
      formats.every((format) => last[format] === span[format])
    ) {
      last.text += text;
    } else {
      tidy.push({ ...span, text });
    }
  }

  const last = tidy.at(-1);
  if (last && "text" in last) last.text = last.text.trimEnd();

  return tidy.filter((span) => !("text" in span) || span.text);
}

/** Badges alone say nothing. */
function hasContent(spans: AnswerSpan[]) {
  return spans.some((span) => !("cites" in span));
}

/** Reads the answer in `markup`, which starts with the element it is in. */
export function readAnswer(
  markup: string,
  extra: Record<string, string> = {},
): EngineAnswer | undefined {
  const selectors = { ...DEFAULTS, ...extra };
  const root = parseFirstElement(markup);
  const body = root && queryOne(root, selectors.answerBody);

  if (!body) return undefined;

  const sources = createSources();
  const walk = (node: AnyNode) => {
    if (isElement(node)) node.children.forEach(walk);
    else sources.collect(readCommentData(node));
  };
  walk(root);

  /** The site behind a link in the text, which a comment next to it names. */
  const siteOfLink = (element: Element) => {
    for (const parent of [element.parent, element.parent?.parent]) {
      for (const node of parent?.children ?? []) {
        const site =
          node.type === "comment" ? siteOfIcon(unescapeData(node.data)) : "";
        if (site) return site;
      }
    }
    return undefined;
  };

  const readSpans = (nodes: AnyNode[], format: Format): AnswerSpan[] =>
    nodes.flatMap((node): AnswerSpan[] => {
      if (isText(node)) return [{ text: node.data, ...format }];
      if (!isElement(node)) return [];

      const citation = readCitation(node);

      if (citation) {
        const cites = sources.citedBy(citation);
        return cites.length ? [{ cites }] : [];
      }

      if ("data-xpm-math-type" in node.attribs) return readMath(node);

      if (isHidden(node) || isReplacedLink(node)) return [];

      switch (node.name) {
        case "br":
          return [{ text: " ", ...format }];
        case "strong":
        case "b":
          return readSpans(node.children, { ...format, bold: true });
        case "em":
        case "i":
          return readSpans(node.children, { ...format, italic: true });
        case "code":
          return readSpans(node.children, { ...format, code: true });
        case "mark":
          return readSpans(node.children, { ...format, mark: true });
        case "a": {
          const title = readPlain(node).trim();
          const link = sources.add(
            node.attribs.href ?? "",
            title,
            siteOfLink(node),
          );
          return readSpans(
            node.children,
            link === undefined ? format : { ...format, link },
          );
        }
        default:
          return readSpans(node.children, format);
      }
    });

  let blockCount = 0;
  let textLength = 0;
  const isFull = () => blockCount >= MAX_BLOCKS || textLength >= MAX_TEXT;

  const readBlocks = (nodes: AnyNode[]): AnswerBlock[] => {
    const blocks: AnswerBlock[] = [];
    let line: AnswerSpan[] = [];
    const add = (block: AnswerBlock) => {
      blockCount += 1;
      blocks.push(block);
    };
    const endLine = () => {
      const content = tidySpans(line);
      line = [];

      if (hasContent(content)) {
        add({ type: "paragraph", content });
        for (const span of content) {
          if ("text" in span) textLength += span.text.length;
        }
      }
    };
    const visit = (node: AnyNode) => {
      if (isFull()) return;

      if (!isElement(node)) {
        if (isText(node)) line.push(...readSpans([node], {}));
        return;
      }

      if (matches(node, selectors.answerInvitation)) return;

      const code =
        node.name === "pre"
          ? node
          : matches(node, selectors.answerCode) && node;

      if (code) {
        const program = queryOne(code, "pre") ?? code;
        const text = readPlain(program).replace(/^\n+|\s+$/gu, "");
        // What stands above the code, unless there is nothing but the code.
        const language = queryOne(code, "pre")
          ? readPlain(code, program).trim()
          : "";
        endLine();

        if (text) {
          textLength += text.length;
          add({
            type: "code",
            text,
            ...(/^[\w+#. -]{1,20}$/u.test(language) ? { language } : {}),
          });
        }
        return;
      }

      if (matches(node, selectors.answerWord)) {
        const read = createReader(node);
        const text = read(selectors.answerWordText);
        const phonetic = read(selectors.answerWordPhonetic);
        const sound = toSoundAddress(
          elementAttr(queryOne(node, selectors.answerWordSound), "src"),
        );
        endLine();
        if (text) {
          add({
            type: "word",
            text,
            ...(phonetic ? { phonetic } : {}),
            ...(sound ? { sound } : {}),
          });
        }
        return;
      }

      if (isTool(node)) {
        // The paragraph before it says what to do with it.
        endLine();
        if (blocks.at(-1)?.type === "paragraph") blocks.pop();
        return;
      }

      if (isHidden(node)) return;

      const isHeading =
        node.attribs.role === "heading" || /^h[1-6]$/u.test(node.name);

      if (isHeading) {
        endLine();
        const content = tidySpans(readSpans(node.children, {}));
        const level = Number(node.attribs["aria-level"] ?? node.name[1]);
        if (hasContent(content)) {
          add({ type: "heading", level: level > 3 ? 4 : 3, content });
        }
      } else if (node.name === "ul" || node.name === "ol") {
        endLine();
        const items = queryAll(node, "li")
          .filter((item) => closest(item, ["ul", "ol"]) === node)
          .map((item) => readBlocks(item.children))
          .filter((item) => item.length > 0);
        if (items.length) {
          add({ type: "list", ordered: node.name === "ol", items });
        }
      } else if (node.name === "table") {
        endLine();
        const rows = queryAll(node, "tr").map((row) => ({
          isHead: row.children.every(
            (cell) => !isElement(cell) || cell.name === "th",
          ),
          cells: row.children
            .filter(isElement)
            .filter(({ name }) => name === "td" || name === "th")
            .map((cell) => tidySpans(readSpans(cell.children, {}))),
        }));
        const head = rows[0]?.isHead ? rows.shift()?.cells : undefined;
        if (rows.length) {
          for (const { cells } of rows) textLength += cells.length * 20;
          add({
            type: "table",
            head: head ?? [],
            rows: rows.map(({ cells }) => cells),
          });
        }
      } else if (
        BLOCK_TAGS.has(node.name) &&
        !hasStyle(node, "display", "contents")
      ) {
        endLine();
        node.children.forEach(visit);
        endLine();
      } else if (
        hasStyle(node, "display", "contents") &&
        !isReplacedLink(node)
      ) {
        node.children.forEach(visit);
      } else {
        line.push(...readSpans([node], {}));
      }
    };

    nodes.forEach(visit);
    endLine();
    return blocks;
  };

  const blocks = readBlocks(body.children);
  return blocks.length ? { blocks, sources: sources.list } : undefined;
}

/**
 * Google writes the text of a link before it knows where that leads, and adds
 * the link itself right after it.
 */
function isReplacedLink(element: Element) {
  const next = element.next;
  return (
    /^pl-/u.test(element.attribs.id ?? "") &&
    next !== null &&
    isElement(next) &&
    queryOne(next, "a[href]") !== null
  );
}

function closest(element: Element, names: string[]) {
  let parent = element.parent;
  while (parent && !(isElement(parent) && names.includes(parent.name))) {
    parent = parent.parent;
  }
  return parent;
}

function unescapeData(data: string) {
  return data.replace(/\\u003d/gu, "=").replace(/\\u0026/gu, "&");
}

/** Tells the browser lane what to read on for after the results. */
export function expectAnswer(
  extra: Record<string, string>,
): NonNullable<EngineHttpRequest["browser"]>["more"] {
  const { answerMarker, laterAnswerMarker, laterAnswerPath } = {
    ...DEFAULTS,
    ...extra,
  };
  return {
    rest: answerMarker,
    later: { marker: laterAnswerMarker, path: laterAnswerPath },
  };
}

/** The first part is there with the results, the rest at the page's end. */
async function* readPageAnswer(
  body: string,
  more: ReadableStream<string> | undefined,
  extra: Record<string, string>,
  marker: string,
) {
  let page = body;
  const read = () => readAnswer(completePageAnswer(page, marker) ?? "", extra);
  const first = read();

  if (first) yield first;
  if (!more) return;

  for await (const piece of more) page += piece;

  const complete = read();
  if (complete) yield complete;
}

async function* readLaterAnswer(
  more: ReadableStream<string>,
  extra: Record<string, string>,
  marker: string,
) {
  const stream = createAnswerStream();

  for await (const piece of more) {
    stream.add(piece);
    const answer = readAnswer(stream.read(marker) ?? "", extra);
    if (answer) yield answer;
  }
}

/** The answer on a results page: in it, announced by it, or none. */
export function readGoogleAnswer(
  body: string,
  more: ReadableStream<string> | undefined,
  extra: Record<string, string>,
): AsyncIterable<EngineAnswer> | undefined {
  const { answerMarker, laterAnswerMarker } = { ...DEFAULTS, ...extra };

  if (body.includes(answerMarker)) {
    return readPageAnswer(body, more, extra, answerMarker);
  }

  return more && body.includes(laterAnswerMarker)
    ? readLaterAnswer(more, extra, answerMarker)
    : undefined;
}
