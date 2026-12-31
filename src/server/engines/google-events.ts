// Reads concerts and other events: the dates of a tour with their tickets, or
// what is on in a city.

import { toPictureAddress } from "../../features/search/lib/picture-address.ts";
import type { EventItem, SiteOffer } from "../../features/search/types.ts";
import { webUrl } from "./fields.ts";
import { readSitePage } from "./google-links.ts";
import { placeCard } from "./google-place.ts";
import { withHiddenParts } from "./google-scripts.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementText,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPagePicture, readPictureAddress } from "./page-picture.ts";
import type { EngineCard, EngineSitePage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardEvents: "[data-rpos]:has(.BC12y), [data-rpos]:has(.NCvvle)",
  cardEventsTitle: '.IFnjPb, [role="heading"]',
  /** A date of a tour. */
  cardEventsDate: '[role="listitem"]:has(.BC12y)',
  cardEventsMonth: ".gW1qLc",
  cardEventsDay: ".YBjDnb",
  cardEventsPlace: ".nfFjLb",
  /** "Mon 7:00 PM 2027 · Vantelin Dome Nagoya" */
  cardEventsNote: ".sbTWWb",
  cardEventsPrice: ".aoT1G",
  /** The only seller, if there is no list of them. */
  cardEventsLink: "a.J5mU3",
  cardEventsSeller: ".S646Cf",
  /** A seller in the list. */
  cardEventsTicket: "a.Zxvcad",
  cardEventsTicketSite: ".W0LCVe",
  cardEventsTicketNote: ".trIm2e",
  cardEventsTicketPrice: ".jxO4Ee",
  /** An event in a city, with a picture. */
  cardEventsTile: ".NCvvle",
  cardEventsTileTitle: '[role="heading"]',
  cardEventsTileNote: ".qXy4ec",
};

const MAX_EVENTS = 40;
const MAX_TICKETS = 8;
const MAX_NOTES = 3;

type Selectors = typeof DEFAULTS;
type Event = EventItem<EngineSitePage>;
type Ticket = SiteOffer<EngineSitePage>;

/** Google has the icon of a seller, whose address says where the seller is. */
function readHome(link: Element, html: string) {
  const icon = webUrl(readPictureAddress(html, queryOne(link, "img")));
  return webUrl(icon?.searchParams.get("url"));
}

function readTickets(
  element: Element,
  html: string,
  title: string,
  selectors: Selectors,
): Ticket[] {
  const link = queryOne(element, selectors.cardEventsLink);
  const seller =
    link && shortText(elementText(queryOne(link, selectors.cardEventsSeller)));

  if (link && seller) {
    const home = readHome(link, html);
    return [{ page: readSitePage(seller, link.attribs.href, title, home) }];
  }

  return withHiddenParts(element, html)
    .flatMap((part) => queryAll(part, selectors.cardEventsTicket))
    .slice(0, MAX_TICKETS)
    .flatMap((ticket): Ticket[] => {
      const read = createReader(ticket);
      const site = read(selectors.cardEventsTicketSite);
      const terms = [
        read(selectors.cardEventsTicketPrice),
        read(selectors.cardEventsTicketNote),
      ].filter(Boolean);
      return site
        ? [
            {
              page: readSitePage(
                site,
                ticket.attribs.href,
                title,
                readHome(ticket, html),
              ),
              terms: terms.join(" · ") || undefined,
            },
          ]
        : [];
    });
}

function readDate(
  element: Element,
  html: string,
  selectors: Selectors,
): Event[] {
  const read = createReader(element);
  const title = read(selectors.cardEventsPlace);
  if (!title) return [];

  const [time = "", ...rest] =
    read(selectors.cardEventsNote)?.split(" · ") ?? [];
  // The year stands behind the time, which belongs to the day.
  const year = /\s(20\d\d)$/u.exec(time)?.[1];
  const notes = [year ? time.slice(0, -5) : time, ...rest].filter(Boolean);
  return [
    {
      title,
      month: read(selectors.cardEventsMonth),
      day: read(selectors.cardEventsDay),
      year,
      notes: notes.slice(0, MAX_NOTES),
      price: read(selectors.cardEventsPrice),
      tickets: readTickets(
        element,
        html,
        [title, ...rest].join(" "),
        selectors,
      ),
    },
  ];
}

/** "Jan 2, 8:00 PM" and "2. Jan., 20:00": what a calendar shows, and the time. */
function readLeaf(date = "") {
  const [first = "", time, ...others] = date.split(", ");
  const month = /\p{L}{3,}/u.exec(first)?.[0];
  const day = /\d{1,2}/u.exec(first)?.[0];
  if (!month || !day) return { note: date };
  const isWhole = time && /\d:\d/u.test(time) && !others.length;
  return { month, day, note: isWhole ? time : date };
}

function readTile(
  element: Element,
  html: string,
  selectors: Selectors,
): Event[] {
  const title = createReader(element)(selectors.cardEventsTileTitle);
  const notes = queryAll(element, selectors.cardEventsTileNote)
    .slice(0, MAX_NOTES)
    .flatMap((note) => shortText(elementText(note)) ?? []);
  if (!title || !notes.length) return [];

  const image = queryOne(element, "img");
  const { note, ...leaf } = readLeaf(notes[0]);
  return [
    {
      title,
      ...leaf,
      notes: [note, ...notes.slice(1)],
      picture:
        readPagePicture(html, image?.attribs.id)?.data ??
        toPictureAddress(readPictureAddress(html, image)),
      query: [title, ...notes.slice(1)].join(" "),
      tickets: [],
    },
  ];
}

/** The events of a page, or undefined if it has none. */
export function readGoogleEvents(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardEvents);
  const title = card && createReader(card)(selectors.cardEventsTitle);
  if (!card || !title) return undefined;

  const events = withHiddenParts(card, html)
    .flatMap((part) => [
      ...queryAll(part, selectors.cardEventsDate).map((date) =>
        readDate(date, html, selectors),
      ),
      ...queryAll(part, selectors.cardEventsTile).map((tile) =>
        readTile(tile, html, selectors),
      ),
    ])
    .flat()
    .slice(0, MAX_EVENTS);

  return events.length
    ? { kind: "events", title, events, ...placeCard(document, card, extra) }
    : undefined;
}
