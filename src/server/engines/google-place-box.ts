// Reads what the info box of a place has beyond facts: links to its website,
// its menu and the like, what a ticket or a night costs, how busy it is, what
// it says about itself, what others say about it and its latest posts.

import type { InfoBox } from "../../features/search/types.ts";
import { readGoogleBusyTimes } from "./google-hours.ts";
import { readGoogleLink, readNamedPage } from "./google-links.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  isText,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineSitePage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  /** "Temporarily closed" */
  infoNotice: '[data-md="124"] .hBA2d',
  /** Buttons such as "Website". */
  infoLink: '[data-md="779"] a[href]',
  /** Hotels have the address of their website written out. */
  infoSite: '[data-attrid="subtitle"] a.LCw11c',
  /** Lines such as "Menu: kronenhalle.com". */
  infoLinkLine: '[data-md="85"]',
  infoLinkLabel: ".GKdNbc",
  infoLinkSite: "a.TGGKTb",
  infoTickets: '[data-md="738"]:has(a.x5NOd)',
  /** Without the ones that paid for it. */
  infoNights:
    '[data-attrid="kc:/local:hotel booking"]:has([data-section-type="organic"] a.Ba8ysd)',
  infoPricesTitle: '[role="heading"]',
  infoPricesDate: ".VvMZ3b + span",
  infoPrice: 'a.x5NOd, [data-section-type="organic"] a.Ba8ysd',
  infoPriceSite: ".xCbfNe, .XmKKw",
  infoPriceValue: ".YBpCJe, .MOw9od",
  infoPriceNote: ".IpVKFd, .T5ELkc, .PMmhq",
  infoWords: '[data-md="335"]',
  infoWordsText: "[data-long-text], .PQbOE + div",
  /** Without the names and the pictures of the people who wrote them. */
  infoQuote: ".jfz:has(.HTXQwb)",
  infoQuoteText: ".HTXQwb a",
  /** "Rated 5.0 out of 5," */
  infoQuoteStars: '[role="img"][aria-label]',
  infoPost: '[data-md="230"] [data-post-id]',
  infoPostTitle: ".zatzn",
  infoPostText: ".A5yTVb",
  infoPostDate: ".YVTtC",
  infoPostAge: ".Ufkx2c",
  infoPostLink: "a[href]",
};

const MAX_LINKS = 8;
const MAX_PRICES = 8;
const MAX_POSTS = 3;
const MAX_QUOTES = 3;
const MAX_WORDS = 1_000;
const MAX_POST = 240;

type Selectors = typeof DEFAULTS;
type Box = InfoBox<EngineSitePage>;
type PlaceBox = Pick<
  Box,
  "busy" | "links" | "notice" | "offers" | "posts" | "quotes" | "words"
>;

function readLinks(
  document: Document,
  title: string,
  selectors: Selectors,
): Box["links"] {
  const toLinks = (links: Element[], label?: string) =>
    links.flatMap((link) => {
      const site = shortText(elementText(link));
      if (!site || !readGoogleLink(link.attribs.href ?? "")) return [];
      const page = readNamedPage(site, link.attribs.href, title);
      return [{ label: label ?? page.site, page }];
    });

  const [button, ...buttons] = toLinks(queryAll(document, selectors.infoLink));
  const [site] = toLinks(queryAll(document, selectors.infoSite));
  const website = button ?? site;
  const links = [
    ...(website ? [{ ...website, page: site?.page ?? website.page }] : []),
    ...buttons,
    ...queryAll(document, selectors.infoLinkLine).flatMap((line) =>
      toLinks(
        queryAll(line, selectors.infoLinkSite),
        createReader(line)(selectors.infoLinkLabel)?.replace(/\s*:$/u, ""),
      ),
    ),
  ];
  const nameOf = ({ label, page }: Box["links"][number]) =>
    `${label} ${page.site}`;
  return links
    .filter(
      (link, index) =>
        links.findIndex((other) => nameOf(other) === nameOf(link)) === index,
    )
    .slice(0, MAX_LINKS);
}

/** The words of an element without those of the elements in it. */
function ownText(element: Element | null) {
  return shortText(
    element?.children
      .filter(isText)
      .map(({ data }) => data)
      .join(" "),
  );
}

function readPrices(
  list: Element,
  html: string,
  title: string,
  selectors: Selectors,
): Box["offers"] {
  const name = createReader(list)(selectors.infoPricesTitle);
  const offers = queryAll(list, selectors.infoPrice).flatMap((offer) => {
    const site = ownText(queryOne(offer, selectors.infoPriceSite));
    const price = createReader(offer)(selectors.infoPriceValue);
    if (!site || !price) return [];

    const notes = queryAll(offer, selectors.infoPriceNote).flatMap(
      (note) => shortText(elementText(note)?.replace(/•/gu, "·")) ?? [],
    );
    return [
      {
        page: readNamedPage(site, offer.attribs.href, title),
        price,
        terms: notes.join(" · ") || undefined,
        logo: readPicture(html, queryOne(offer, "img")),
      },
    ];
  });
  const sites = offers.map(({ page }) => page.site);

  return name && offers.length
    ? [
        {
          title: name,
          notes: [
            ...new Set(
              queryAll(list, selectors.infoPricesDate).flatMap(
                (date) => shortText(elementText(date)) ?? [],
              ),
            ),
          ].slice(0, 2),
          offers: offers
            .filter(({ page }, index) => sites.indexOf(page.site) === index)
            .slice(0, MAX_PRICES),
        },
      ]
    : [];
}

function readWords(
  document: Document,
  selectors: Selectors,
): Box["words"] | undefined {
  const card = queryOne(document, selectors.infoWords);
  const element = card && queryOne(card, selectors.infoWordsText);
  const title = card && createReader(card)('[role="heading"]');
  const text = shortText(
    element?.attribs["data-long-text"] ?? elementText(element),
    MAX_WORDS,
  )?.replace(/^"(.+)"$/u, "$1");
  return title && text ? { title, text } : undefined;
}

function readQuotes(document: Document, selectors: Selectors): Box["quotes"] {
  return queryAll(document, selectors.infoQuote)
    .flatMap((quote) => {
      const text = createReader(quote)(selectors.infoQuoteText, MAX_POST);
      const label = elementAttr(
        queryOne(quote, selectors.infoQuoteStars),
        "aria-label",
      );
      const stars = /[1-5](?=[.,]0\b)/u.exec(label ?? "")?.[0];
      return text && stars
        ? [{ text: text.replace(/^"(.+)"$/u, "$1").trim(), stars }]
        : [];
    })
    .slice(0, MAX_QUOTES);
}

function readPosts(
  document: Document,
  title: string,
  selectors: Selectors,
): Box["posts"] {
  return queryAll(document, selectors.infoPost)
    .flatMap((post) => {
      const read = createReader(post);
      const text = read(selectors.infoPostText, MAX_POST);
      const link = queryAll(post, selectors.infoPostLink).find(({ attribs }) =>
        readGoogleLink(attribs.href ?? ""),
      );
      const label = shortText(elementText(link));
      return text
        ? [
            {
              title: read(selectors.infoPostTitle, MAX_POST),
              text,
              notes: [
                read(selectors.infoPostDate) ?? read(selectors.infoPostAge),
              ].flatMap((note) => note ?? []),
              link:
                link && label
                  ? {
                      label,
                      page: readNamedPage(title, link.attribs.href, title),
                    }
                  : undefined,
            },
          ]
        : [];
    })
    .slice(0, MAX_POSTS);
}

/** `title` is the name of the place, `html` the source of `document`. */
export function readGooglePlaceBox(
  document: Document,
  html: string,
  title: string,
  extra: Record<string, string> = {},
): PlaceBox {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  return {
    notice: createReader(document)(selectors.infoNotice),
    links: readLinks(document, title, selectors),
    offers: [selectors.infoNights, selectors.infoTickets].flatMap((list) => {
      const element = queryOne(document, list);
      return element ? readPrices(element, html, title, selectors) : [];
    }),
    busy: readGoogleBusyTimes(document, html, extra),
    words: readWords(document, selectors),
    quotes: readQuotes(document, selectors),
    posts: readPosts(document, title, selectors),
  };
}
