// Reads the box that Google shows next to the results of a person, a place, a
// company, a film and the like: what it is, a picture, a description, facts.
//
// The box has no element of its own. Its parts are spread over the page, on
// some pages between the results, and are known by the attributes that name
// the piece of data they show, such as data-attrid="kc:/people/person:born".
// Everything on it that only works on Google stays out: maps, its own reviews,
// videos.

import { toPictureAddress } from "../../features/search/lib/picture-address.ts";
import type {
  InfoBoxFact,
  InfoBoxPicture,
  InfoBoxText,
} from "../../features/search/types.ts";
import { clampText, cutEnd, webUrl } from "./fields.ts";
import { readGoogleHours, readIsOpen } from "./google-hours.ts";
import {
  readGoogleLink,
  readGoogleQuery,
  readSitePage,
} from "./google-links.ts";
import { readGooglePlaceBox } from "./google-place-box.ts";
import { shortText } from "./google-text.ts";
import { readGoogleServices } from "./google-watch.ts";
import {
  type AnyNode,
  type Document,
  type Element,
  elementText,
  isElement,
  isText,
  matches,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPagePicture, readPictureAddress } from "./page-picture.ts";
import type { EngineInfoBox } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  infoTitle: '[data-attrid="title"]',
  /** Its last words say what it is, unless they are a way to get there. */
  infoSubtitle: '[data-attrid="subtitle"]',
  infoSubtitleLink: 'a[data-local-attribute="d3ph"], a[href^="/goto"]',
  infoRating: ".yi40Hd, .Aq14fc",
  infoDescription:
    '[data-attrid="description"], [data-attrid="VisualDigestDescription"], [data-md="179"]',
  infoDescriptionText: ".kno-rdesc > span, [data-owe] > span, .Yy0acb",
  /** The button behind it that opens the rest, which the page has anyway. */
  infoDescriptionMore: ".piXPB",
  /** What Google itself writes about a place, if there is nothing else. */
  infoSummary: ".ggV7z, .mPcsfb",
  infoPicture:
    '[data-attrid="VisualDigestFirstImageResult"] img[id], [data-attrid="VisualDigestImageResult"] img[id], [data-attrid="TravelImageFeedback"] img[id], [data-attrid="image"] img[id], .luibli img[id], .s55YNe img[data-iid], .Nk6nhc img[data-iid]',
  /** A line such as "Capital: Nairobi". */
  infoFact:
    '[data-md]:has(.w8qArf), [data-md]:has(.hOiVKe), [data-md="142"], [data-md="143"], [data-md="800"], :has(> .UW1x8c), .F69Jbc:has(.THkfd)',
  infoFactLabel: ".w8qArf, .hOiVKe, .qcfW5d, .BwVoq, .GKdNbc, .UW1x8c, .lLVkmd",
  infoFactValue:
    '.LrzXr, .IxTADb, .qcfW5d + a, .gMNMze, .GKdNbc + span, .UW1x8c + span, .il6UG, [role="button"][aria-expanded]:not(:has(.GKdNbc)) > :first-child',
  /** Where the value is a row of short texts, such as "Free Wi-Fi". */
  infoFactItem: ".THkfd",
  /** Who said so, and buttons. */
  infoFactExtra: ".iGP8Ue, .ZZhrTe",
  infoAddress: '[data-md="1002"]',
  infoHours: '[data-md="1005"]',
  infoHoursStatus: '[style*="color:"]',
  /** The hours of something else there: "Delivery: Now · Ends 4 AM". */
  infoHoursOther: ".XK6DDf",
  infoHoursOtherName: "b",
  infoPhone: 'a[data-local-attribute="d3ph"]',
  /** A card with a label, a value and maybe a second line. */
  infoCard: '[data-attrid^="lab/fact/1p/"]',
  infoCardLabel: ".mIkrUd",
  infoCardValue: ".TLIZ",
  /** People or works, with pictures: a cast, the members of a band. */
  infoList:
    '[data-attrid^="kc:/"][data-md="228"], [data-attrid^="kc:/"][data-md="318"], [data-offering-set-index]',
  infoListItem: "[data-rentity], [data-offering-index]",
  infoListName: '[role="heading"], [data-original-name]',
  infoProfile: '[data-attrid="kc:/common/topic:social media presence"] a[href]',
  /** What other sites think of a film, a book or a game. */
  infoScore:
    '[data-attrid$=":reviews"] a[href], .eD8fgb a[href], a.Ct4vxd[href]',
  infoScoreValue: ".AiE9Ef, .oyHKOe, .vX1WNd",
  infoScoreSite: ".TIupLe, .bItGqe, .Zyo9Wd",
};

const MAX_TITLE = 120;
const MAX_DESCRIPTION = 1_200;
const MAX_LABEL = 60;
const MAX_VALUE = 300;
const MAX_FACTS = 16;
const MAX_LISTS = 3;
const MAX_LIST_ITEMS = 6;
const MAX_PROFILES = 8;
const MAX_SCORES = 4;
const MAX_SCORE = 12;
/** Anything smaller is a name written as a logo, next to the same name. */
const MIN_PICTURE_SIDE = 40;
/** Twice as many points as the box is wide, for sharp screens. */
const PHOTO_SIZE = { width: 640, height: 426 };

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

/** Text with links to other searches, without what matches `extra`. */
function readValue(element: Element, extra: string): InfoBoxText[] {
  const pieces: InfoBoxText[] = [];
  const visit = (node: AnyNode) => {
    if (isText(node)) {
      pieces.push({ text: node.data });
    } else if (isElement(node) && !matches(node, extra)) {
      const href = node.name === "a" ? (node.attribs.href ?? "") : "";
      const query = readGoogleQuery(href);
      const text = query && elementText(node);
      if (text) pieces.push({ text, query });
      // A button to another site, such as "Online chat", says nothing.
      else if (!readGoogleLink(href)) node.children.forEach(visit);
    }
  };
  visit(element);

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

/** Says of an address where it is, for a map. */
function withPlace(value: InfoBoxText[], title: string) {
  const text = value.map((piece) => piece.text).join("");
  // "75001 Paris, France" alone would be the whole quarter.
  const place = /^\d{4,}\D+$/u.test(text) ? `${title}, ${text}` : text;
  return text ? [{ text, place }] : [];
}

/** Sets "Closed" apart from the rest of "Closed · Opens 9 AM". */
function withStatus(value: InfoBoxText[], status: Element | null) {
  const isOpen = readIsOpen(status);
  const start = shortText(elementText(status)) ?? "";
  const [first, ...others] = value;
  return first && start && isOpen !== undefined && first.text.startsWith(start)
    ? [
        { text: start, isOpen },
        { text: first.text.slice(start.length) },
        ...others,
      ].filter(({ text }) => text)
    : value;
}

function readFacts(
  document: Document,
  html: string,
  title: string,
  selectors: Selectors,
  extra: Record<string, string>,
  isPart: IsPart,
) {
  const facts = new Map<string, InfoBoxFact>();
  const add = (
    label: string,
    value: InfoBoxText[],
    more?: Pick<InfoBoxFact, "days">,
  ) => {
    const key = label.toLowerCase();
    if (key && value.length && !facts.has(key))
      facts.set(key, { label, value, ...more });
  };

  for (const line of queryAll(document, selectors.infoFact).filter(isPart)) {
    const label = readLabel(queryOne(line, selectors.infoFactLabel));
    const phone = queryOne(line, selectors.infoPhone);
    if (phone) {
      add(label, readPhone(phone));
      continue;
    }

    const element = queryOne(line, selectors.infoFactValue);
    if (!element) continue;

    const items = queryAll(element, selectors.infoFactItem);
    const value = items.length
      ? tidyValue([
          { text: items.map((item) => elementText(item)).join(" · ") },
        ])
      : readValue(element, selectors.infoFactExtra);

    if (matches(line, selectors.infoAddress)) {
      add(label, withPlace(value, title));
    } else if (matches(line, selectors.infoHours)) {
      const days = readGoogleHours(line, html, extra);
      add(
        label,
        withStatus(value, queryOne(element, selectors.infoHoursStatus)),
        days.length ? { days } : undefined,
      );
      for (const other of queryAll(line, selectors.infoHoursOther)) {
        const name = elementText(queryOne(other, selectors.infoHoursOtherName));
        const text = elementText(other)?.slice(name?.length ?? 0);
        add(readLabel(queryOne(other, selectors.infoHoursOtherName)), [
          ...tidyValue([{ text: text?.replace(/^\s*:\s*/u, "") ?? "" }]),
        ]);
      }
    } else {
      add(label, value);
    }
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

  // How to get to a place and when it is open comes before everything else.
  const lines = [...facts.values()];
  const isVisit = ({ days, value }: InfoBoxFact) =>
    Boolean(days) || value.some(({ phone, place }) => phone || place);
  return [
    ...lines.filter(isVisit),
    ...cards,
    ...lines.filter((line) => !isVisit(line)),
  ].slice(0, MAX_FACTS);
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
      const heading = queryOne(item, selectors.infoListName);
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
 * Somebody's photo of a place, which the page only gives an address. That
 * ends with the size, as "=w326-h312-n-k-no", and Google has every other one.
 */
function readPhoto(html: string, image: Element): InfoBoxPicture | undefined {
  const [source, size] =
    readPictureAddress(html, image, image.attribs["data-iid"])?.split("=") ??
    [];
  const data = size?.includes("w")
    ? toPictureAddress(
        `${source}=w${PHOTO_SIZE.width}-h${PHOTO_SIZE.height}-p-k-no`,
      )
    : undefined;
  return data ? { data, ...PHOTO_SIZE } : undefined;
}

function findPicture(
  document: Document,
  html: string,
  selectors: Selectors,
  isPart: IsPart,
): EngineInfoBox["picture"] {
  const images = queryAll(document, selectors.infoPicture).filter(isPart);
  const isLarge = ({ height, width }: InfoBoxPicture) =>
    Math.min(width, height) >= MIN_PICTURE_SIDE;

  for (const image of images) {
    const picture = readPagePicture(html, image.attribs.id);
    if (!picture || !isLarge(picture)) continue;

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

  // The page itself has no picture, only the address of one.
  for (const image of images) {
    const photo = readPhoto(html, image);
    if (photo) return photo;
  }

  return undefined;
}

/** A link to a site that is only named, about `title`. */
function readPage(link: Element | null, title: string) {
  const site = elementText(link);
  return link && site && site.length <= MAX_LABEL
    ? readSitePage(site, link.attribs.href, title)
    : undefined;
}

function readScores(
  document: Document,
  title: string,
  selectors: Selectors,
  isPart: IsPart,
): EngineInfoBox["scores"] {
  const scores = queryAll(document, selectors.infoScore)
    .filter(isPart)
    .flatMap((link) => {
      const value = elementText(queryOne(link, selectors.infoScoreValue));
      const site = elementText(queryOne(link, selectors.infoScoreSite));
      return value && value.length <= MAX_SCORE && site
        ? [{ value, page: readSitePage(site, link.attribs.href, title) }]
        : [];
    });
  return uniqueBy(scores, ({ page }) => page.site).slice(0, MAX_SCORES);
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
  // "8,021 Google reviews", "(31K)" or "1,2 Mio. Rezensionen"
  const count = /\d[\d.,'’\s]*(?:[KM]\b|Mio\.|Tsd\.)?/u.exec(
    elementText(subtitle && queryOne(subtitle, "a")) ?? "",
  )?.[0];
  const about = queryOne(document, selectors.infoDescription);
  const text = about && queryOne(about, selectors.infoDescriptionText);
  const description =
    cutEnd(
      elementText(text) ?? "",
      elementText(text && queryOne(text, selectors.infoDescriptionMore)),
    ) ||
    (elementText(queryOne(document, selectors.infoSummary)) ?? "").replace(
      /\s*[-–]\s*Google$/u,
      "",
    );
  const facts = uniqueBy(
    [
      ...readFacts(document, html, title, selectors, extra, isPart),
      ...readLists(document, title, selectors, isPart),
    ],
    ({ label }) => label,
  );

  const place = readGooglePlaceBox(document, html, title, extra);

  if (!description && !facts.length) return undefined;

  return {
    title,
    subtitle:
      childElements(subtitle)
        .filter((element) => !matches(element, selectors.infoSubtitleLink))
        .map((element) => elementText(element))
        .findLast((words) => words && /\p{L}/u.test(words)) ??
      elementText(subtitle),
    rating:
      rating && count && /^[1-5][.,]\d$/u.test(rating)
        ? { value: rating, count: count.trim() }
        : undefined,
    scores: readScores(document, title, selectors, isPart),
    description: clampText(description, MAX_DESCRIPTION) || undefined,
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
    ...place,
    services: readGoogleServices(document, html, title, extra),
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
