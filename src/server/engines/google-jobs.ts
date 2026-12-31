// Reads the job offers that Google collects from many sites. The page has
// everything about each of them, also what it shows only after a click.

import type { JobItem } from "../../features/search/types.ts";
import { clampText } from "./fields.ts";
import { readNamedPage } from "./google-links.ts";
import { findBlock, placeCard } from "./google-place.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type AnyNode,
  type Document,
  type Element,
  elementAttr,
  elementText,
  isElement,
  isText,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineCard, EngineSitePage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardJobs: "[data-rpos], #rso > .MjjYud",
  cardJobsTitle: '[role="heading"][aria-level="2"]',
  cardJob: '[data-share-url*="ibp=htl;jobs"]',
  cardJobTitle: ".PUpOsf",
  cardJobCompany: ".a3jPc",
  /** "Bern • über Bundesagentur Für Arbeit" */
  cardJobNotes: ".FqK3wc",
  cardJobFact: ".Yf9oye",
  cardJobLogo: "img",
  /** What a click opens. */
  cardJobDetails: "template",
  cardJobText: ".OOyDTc, .ejCXj",
  cardJobOffer: "a.brKmxb[href]",
};

const MAX_JOBS = 10;
const MAX_OFFERS = 8;
const MAX_PARTS = 6;
const MAX_TITLE = 160;
const MAX_TEXT = 5_000;
/** "Apply directly on LinkedIn", "Unter Jooble bewerben" */
const OFFER = [
  /^Apply (?:directly )?on (.+)$/iu,
  /^Direkt bewerben auf (.+)$/iu,
  /^Unter (.+) bewerben$/iu,
];

type Selectors = typeof DEFAULTS;
type Job = JobItem<EngineSitePage>;

const CURRENCY = /(?:\p{Sc}|CHF)/u;

/** "18–20 an hour" has its currency only in the label: "Salary $18–$20 …". */
function readFact(element: Element) {
  const text = shortText(elementText(element));
  const label = shortText(elementAttr(element, "aria-label"));
  return text && /^\d/u.test(text) && !CURRENCY.test(text) && label
    ? (/(?:\p{Sc}|CHF|\d).*\d.*/u.exec(
        CURRENCY.test(label) ? label : "",
      )?.[0] ?? text)
    : text;
}

/** The text of an element with its line breaks. */
function readLines(node: AnyNode): string {
  if (isText(node)) return node.data.replace(/\s+/gu, " ");
  if (!isElement(node)) return "";
  return node.name === "br" ? "\n" : node.children.map(readLines).join("");
}

function readText(details: Element, selectors: Selectors) {
  const text = queryAll(details, selectors.cardJobText)
    .map(readLines)
    .join("")
    .replace(/ *\n */gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  return text ? clampText(text, MAX_TEXT) : undefined;
}

function readOffers(
  details: Element,
  title: string,
  selectors: Selectors,
): Job["offers"] {
  const offers = new Map<string, Job["offers"][number]>();

  for (const link of queryAll(details, selectors.cardJobOffer)) {
    const label = shortText(elementText(link));
    const site =
      OFFER.map((pattern) => pattern.exec(label ?? "")?.[1]).find(Boolean) ??
      label;
    if (!site || offers.has(site)) continue;
    if (offers.size === MAX_OFFERS) break;
    offers.set(site, { page: readNamedPage(site, link.attribs.href, title) });
  }

  return [...offers.values()];
}

function readJob(element: Element, html: string, selectors: Selectors): Job[] {
  const read = createReader(element);
  const title = read(selectors.cardJobTitle, MAX_TITLE);
  const company = read(selectors.cardJobCompany);
  if (!title || !company) return [];

  const details = queryOne(element, selectors.cardJobDetails);
  const offers = details ? readOffers(details, title, selectors) : [];
  if (!details || !offers.length) return [];

  return [
    {
      title,
      company,
      notes: (read(selectors.cardJobNotes, MAX_TITLE)?.split("•") ?? [])
        .map((note) => note.trim())
        .filter(Boolean),
      facts: queryAll(element, selectors.cardJobFact)
        .flatMap((fact) => readFact(fact) ?? [])
        .slice(0, MAX_PARTS),
      logo: readPicture(html, queryOne(element, selectors.cardJobLogo)),
      text: readText(details, selectors),
      offers,
    },
  ];
}

/** The job offers of a page, or undefined if it has none. */
export function readGoogleJobs(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const items = queryAll(document, selectors.cardJob);
  const block = items[0] && findBlock(items[0], selectors.cardJobs);
  const title = block && createReader(block)(selectors.cardJobsTitle);
  const jobs = items
    .slice(0, MAX_JOBS)
    .flatMap((item) => readJob(item, html, selectors));

  return title && jobs.length
    ? {
        kind: "jobs",
        // It has marks where a long word may be broken.
        title: title.replaceAll("\u00ad", ""),
        jobs,
        ...placeCard(document, block, extra),
      }
    : undefined;
}
