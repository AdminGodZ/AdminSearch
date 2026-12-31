// Reads the box that Google shows next to the results of a person, a place, a
// company, a film and the like: what it is, a picture, a description, facts.
//
// The box has no element of its own. Its parts are spread over the page, on
// some pages between the results, and are known by the attributes that name
// the piece of data they show, such as data-attrid="kc:/people/person:born".
// Everything on it that only works on Google stays out: maps, reviews,
// tickets, videos.

import type {
  InfoBoxFact,
  InfoBoxPicture,
  InfoBoxText,
} from "../../features/search/types.ts";
import { clampText, webUrl } from "./fields.ts";
import { GOOGLE_ORIGIN, readGoogleLink, readSiteName } from "./google-links.ts";
import {
  type AnyNode,
  type Document,
  type Element,
  elementText,
  isElement,
  isText,
  normalizeText,
  queryAll,
  queryOne,
} from "./html.ts";
import { readImageSize } from "./image-size.ts";
import type { EngineInfoBox, EngineInfoBoxPage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  infoTitle: '[data-attrid="title"]',
  /** Its last element says what it is; before that may be a rating. */
  infoSubtitle: '[data-attrid="subtitle"]',
  infoRating: ".yi40Hd, .Aq14fc",
  infoDescription:
    '[data-attrid="description"], [data-attrid="VisualDigestDescription"], [data-md="179"]',
  infoDescriptionText: ".kno-rdesc > span, [data-owe] > span, .Yy0acb",
  infoPicture:
    '[data-attrid="VisualDigestFirstImageResult"] img[id], [data-attrid="VisualDigestImageResult"] img[id], [data-attrid="TravelImageFeedback"] img[id], [data-attrid="image"] img[id], .luibli img[id]',
  /** A line such as "Capital: Nairobi". */
  infoFact: "[data-md]:has(.w8qArf)",
  infoFactLabel: ".w8qArf",
  infoFactValue: '.LrzXr, [role="button"][aria-expanded] > :first-child',
  infoPhone: 'a[data-local-attribute="d3ph"]',
  /** A card with a label, a value and maybe a second line. */
  infoCard: '[data-attrid^="lab/fact/1p/"]',
  infoCardLabel: ".mIkrUd",
  infoCardValue: ".TLIZ",
  /** People or works, with pictures: a cast, the members of a band. */
  infoList: '[data-attrid^="kc:/"][data-md="228"]',
  infoListItem: "[data-rentity]",
  infoProfile: '[data-attrid="kc:/common/topic:social media presence"] a[href]',
};

const MAX_TITLE = 120;
const MAX_DESCRIPTION = 1_200;
const MAX_LABEL = 60;
const MAX_VALUE = 300;
const MAX_FACTS = 16;
const MAX_LISTS = 3;
const MAX_LIST_ITEMS = 6;
const MAX_PROFILES = 8;
/** Anything smaller is a name written as a logo, next to the same name. */
const MIN_PICTURE_SIDE = 40;
/** Far more than the 6 to 12 KB of Google's small pictures. */
const MAX_PICTURE_CHARS = 60_000;

/** Which person, place or thing a part of the page is about. */
function readSubject(element: Element) {
  for (let node: Element | null = element; node; ) {
    const id = node.attribs["data-kpid"];
    if (id) return id;
    node = node.parent && isElement(node.parent) ? node.parent : null;
  }
  return undefined;
}

function childElements(element: Element | null) {
  return (element?.children ?? []).filter(isElement);
}

function readLabel(node: AnyNode | null | undefined) {
  const label = (elementText(node) ?? "").replace(/\s*:$/u, "");
  return label.length <= MAX_LABEL ? label : "";
}

/** What a link to another search on Google looks for. */
function readQuery(href: string) {
  const url = webUrl(href, GOOGLE_ORIGIN);
  return url?.origin === GOOGLE_ORIGIN && url.pathname === "/search"
    ? normalizeText(url.searchParams.get("q"))
    : undefined;
}

/** Keeps the first of all items with the same name. */
function uniqueBy<T>(items: T[], nameOf: (item: T) => string) {
  const names = new Set<string>();
  return items.filter((item) => {
    const name = nameOf(item).toLowerCase();
    return !names.has(name) && names.add(name);
  });
}

/** Joins the pieces of a value and removes the space around them. */
function tidyValue(pieces: InfoBoxText[]) {
  const value: InfoBoxText[] = [];
  let length = 0;

  for (const piece of pieces) {
    const last = value.at(-1);
    let text = piece.text.replace(/\s+/gu, " ");
    if (!last || last.text.endsWith(" ")) text = text.trimStart();
    if (!text) continue;

    length += text.length;
    if (length > MAX_VALUE) return [];

    if (last && !last.query && !piece.query) last.text += text;
    else value.push({ ...piece, text });
  }

  const last = value.at(-1);
  if (last) last.text = last.text.trimEnd();
  return value.filter(({ text }) => text);
}

/** Text with links to other searches. */
function readValue(element: Element): InfoBoxText[] {
  const pieces: InfoBoxText[] = [];
  const visit = (node: AnyNode) => {
    if (isText(node)) {
      pieces.push({ text: node.data });
    } else if (isElement(node)) {
      const href = node.name === "a" ? (node.attribs.href ?? "") : "";
      const query = readQuery(href);
      const text = query && elementText(node);
      if (text) pieces.push({ text, query });
      // A button to another site, such as "Online chat", says nothing.
      else if (!readGoogleLink(href)) node.children.forEach(visit);
    }
  };
  element.children.forEach(visit);

  const value = tidyValue(pieces);
  const before = value.at(-2);

  // The rest of a long list is another search: "Nobel Prize · See more".
  if (value.at(-1)?.query && before && /·\s*$/u.test(before.text)) {
    before.text = before.text.replace(/\s*·\s*$/u, "");
    return value.slice(0, -1).filter(({ text }) => text);
  }

  return value;
}

function readPhone(element: Element): InfoBoxText[] {
  const text = elementText(element) ?? "";
  const phone = text.replace(/[^\d+]/gu, "");
  return /^\+?\d{3,15}$/u.test(phone) ? [{ text, phone }] : [];
}

type Selectors = typeof DEFAULTS;
type IsPart = (element: Element) => boolean;

function readFacts(document: Document, selectors: Selectors, isPart: IsPart) {
  const facts = new Map<string, InfoBoxFact>();
  const add = (label: string, value: InfoBoxText[]) => {
    const key = label.toLowerCase();
    if (key && value.length && !facts.has(key))
      facts.set(key, { label, value });
  };

  for (const line of queryAll(document, selectors.infoFact).filter(isPart)) {
    const phone = queryOne(line, selectors.infoPhone);
    const value = phone ?? queryOne(line, selectors.infoFactValue);
    if (!value) continue;
    add(
      readLabel(queryOne(line, selectors.infoFactLabel)),
      phone ? readPhone(phone) : readValue(value),
    );
  }

  const cards: InfoBoxFact[] = [];

  for (const card of queryAll(document, selectors.infoCard).filter(isPart)) {
    const label = readLabel(queryOne(card, selectors.infoCardLabel));
    const name = card.attribs["data-attrid"]?.split("/").at(-1) ?? "";
    const text = childElements(queryOne(card, selectors.infoCardValue))
      .map((line) => elementText(line))
      .filter(Boolean)
      .join(" · ");

    // Many a card repeats a line, which then says more and has links.
    if (
      label &&
      text &&
      text.length <= MAX_VALUE &&
      ![label, name].some((key) => facts.has(key.toLowerCase()))
    ) {
      cards.push({ label, value: [{ text }] });
    }
  }

  return [...cards, ...facts.values()].slice(0, MAX_FACTS);
}

/** The heading of a list, which stands before it. */
function readHeading(list: Element) {
  let element: Element | null = list;

  for (let level = 0; element && level < 3; level += 1) {
    for (let node = element.prev; node; node = node.prev) {
      const label = isElement(node) ? readLabel(node) : "";
      if (label) return label;
    }
    element =
      element.parent && isElement(element.parent) ? element.parent : null;
  }

  return "";
}

function readLists(
  document: Document,
  title: string,
  selectors: Selectors,
  isPart: IsPart,
) {
  const lists: InfoBoxFact[] = [];

  for (const list of queryAll(document, selectors.infoList).filter(isPart)) {
    const label = readHeading(list);
    const pieces: InfoBoxText[] = [];

    for (const item of queryAll(list, selectors.infoListItem).slice(
      0,
      MAX_LIST_ITEMS,
    )) {
      const heading = queryOne(item, '[role="heading"]');
      const text = elementText(heading);
      if (!heading || !text) continue;

      const detail = childElements(
        heading.parent && isElement(heading.parent) ? heading.parent : null,
      )
        .filter((element) => element !== heading)
        .map((element) => elementText(element))
        .find(Boolean);
      // A person is known by the name; "Creep" needs to know whose it is.
      const isWork = /^\d{4}$/u.test(detail ?? "");
      if (pieces.length) pieces.push({ text: ", " });
      pieces.push({ text, query: isWork ? `${text} ${title}` : text });
      if (detail) pieces.push({ text: ` (${detail})` });
    }

    const value = tidyValue(pieces);
    if (label && value.length) lists.push({ label, value });
  }

  return lists.slice(0, MAX_LISTS);
}

/**
 * The small picture that the page itself already has. A script sets it:
 * var s='data:image/webp;base64,…';var ii=['dimg_1'];_setImagesSrc(ii,s);
 */
function readPicture(html: string, id: string): InfoBoxPicture | undefined {
  const used = html.indexOf(`'${id}'`);
  const start = html.lastIndexOf("'data:image/", used) + 1;

  if (used < 0 || start < 1 || used - start > MAX_PICTURE_CHARS) {
    return undefined;
  }

  const [, type, content] =
    /^data:image\/(png|jpeg|webp);base64,([\w+/]+(?:=|\\x3d)*)';\s*var ii=\[[^\]]*$/u.exec(
      html.slice(start, used),
    ) ?? [];

  if (!type || !content) return undefined;

  const base64 = content.replaceAll("\\x3d", "=");
  const size = readImageSize(Buffer.from(base64, "base64"));
  return size && Math.min(size.width, size.height) >= MIN_PICTURE_SIDE
    ? { data: `data:image/${type};base64,${base64}`, ...size }
    : undefined;
}

function findPicture(
  document: Document,
  html: string,
  selectors: Selectors,
  isPart: IsPart,
): EngineInfoBox["picture"] {
  for (const image of queryAll(document, selectors.infoPicture).filter(
    isPart,
  )) {
    const picture = readPicture(html, image.attribs.id ?? "");
    if (!picture) continue;

    let holder: Element | null = image;
    while (holder && !holder.attribs["data-lpage"]) {
      holder = holder.parent && isElement(holder.parent) ? holder.parent : null;
    }

    const page = webUrl(holder?.attribs["data-lpage"]);
    // Some pictures only say where Google keeps them.
    return page && !page.hostname.endsWith(".gstatic.com")
      ? { ...picture, url: page.href }
      : picture;
  }

  return undefined;
}

/** A link to a site that is only named, about `title`. */
function readPage(link: Element | null, title: string) {
  const site = elementText(link);
  if (!link || !site || site.length > MAX_LABEL) return undefined;

  const target = readGoogleLink(link.attribs.href ?? "");
  const page: EngineInfoBoxPage = { site };

  if (target && "url" in target) {
    page.result = { title, url: target.url };
  } else if (target) {
    const url = readSiteName(site)?.href;
    if (url) page.result = { title, url, hidden: target };
  }

  return page;
}

/**
 * The info box of a page, or undefined when the page has none that says more
 * than the name of its subject. `html` is the source of `document`.
 */
export function readGoogleInfoBox(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineInfoBox | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const heading = queryOne(document, selectors.infoTitle);
  const title = clampText(elementText(heading) ?? "", MAX_TITLE);

  if (!heading || !title) return undefined;

  const subject = readSubject(heading);
  const isPart = (element: Element) => {
    const other = readSubject(element);
    return !subject || !other || other === subject;
  };
  const subtitle = queryOne(document, selectors.infoSubtitle);
  const rating = elementText(
    subtitle && queryOne(subtitle, selectors.infoRating),
  );
  const count = /\d[\d.,'’\s]*/u.exec(
    elementText(subtitle && queryOne(subtitle, "a")) ?? "",
  )?.[0];
  const about = queryOne(document, selectors.infoDescription);
  const description = elementText(
    about && queryOne(about, selectors.infoDescriptionText),
  );
  const facts = uniqueBy(
    [
      ...readFacts(document, selectors, isPart),
      ...readLists(document, title, selectors, isPart),
    ],
    ({ label }) => label,
  );

  if (!description && !facts.length) return undefined;

  return {
    title,
    subtitle:
      childElements(subtitle)
        .map((element) => elementText(element))
        .findLast(Boolean) ?? elementText(subtitle),
    rating:
      rating && count && /^[1-5][.,]\d$/u.test(rating)
        ? { value: rating, count: count.trim() }
        : undefined,
    description: description && clampText(description, MAX_DESCRIPTION),
    source: about
      ? readPage(
          queryAll(about, "a[href]").find((link) =>
            readGoogleLink(link.attribs.href ?? ""),
          ) ?? null,
          title,
        )
      : undefined,
    picture: findPicture(document, html, selectors, isPart),
    facts,
    profiles: uniqueBy(
      queryAll(document, selectors.infoProfile)
        .filter(isPart)
        .flatMap((link) => {
          const page = readPage(link, title);
          return page?.result ? [page] : [];
        }),
      ({ site }) => site,
    ).slice(0, MAX_PROFILES),
  };
}
