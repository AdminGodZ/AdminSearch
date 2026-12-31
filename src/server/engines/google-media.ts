// Reads the news, posts, videos and short videos that Google shows between
// the results, or above them when the search is about the news.

import type { MediaCard, MediaItem } from "../../features/search/types.ts";
import { readSitePage } from "./google-links.ts";
import { placeCard } from "./google-place.ts";
import { calmText, createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  isElement,
  matches,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineCard, EngineSitePage } from "./types.ts";

type Item = MediaItem<EngineSitePage>;
type Kind = MediaCard["kind"];

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  /** Every block of the page, and what it is called. */
  cardMediaBlock: "[data-rpos]",
  cardMediaTitle: '[role="heading"][aria-level="2"]',
  /** Another sort of block has its title in this attribute. */
  cardMediaCluster: '[data-attrid^="lab/cluster/title/"]',
  cardMediaPicture: ".uhHOwf:not(.QyR1Ze) img",
  /** The sign of the site. */
  cardMediaLogo: ".QyR1Ze img, .Vwoesf img",
  cardMediaDuration: ".c8rnLc",
  /** An article or a post. */
  cardStory: "[data-news-doc-id]",
  cardStoryTitle: '.n0jPhd, .eAaXgc[role="heading"]',
  /** An article. Posts are built in another way. */
  cardArticle: ".m7jPZ",
  /** Who wrote it, and on which site. */
  cardStoryAuthor: ".MgUUmf, .sTl1Td, .R8BTeb",
  cardStorySite: ".appd0, .xuPcX",
  /** What the author is known for. The site is behind the author then. */
  cardStoryAbout: ".BkZg4c",
  cardStoryTime: "[data-ts]",
  /** For example "190+ comments". */
  cardStoryNote: ".rbYSKb > span:not([data-ts]), .cyspcb > span:not([data-ts])",
  cardStoryComment: ".wyyzhb > span:not(.Aorpz)",
  cardVideo: ".KYaZsb",
  cardVideoTitle: ".cHaqb",
  /** For example "YouTube · NBC Sports", and "5 hours ago" behind it. */
  cardVideoSource: ".Sg4azc",
  cardVideoTime: ".Sg4azc + *",
  cardClip: ".MYHjcd",
  cardClipTitle: ".Yt787",
  cardClipSource: ".E51IV",
};

const MAX_ITEMS = 10;
const MAX_TITLE = 280;
/** The year 2100. */
const MAX_SECONDS = 4_102_444_800;
/** News may be the reason for the search. The rest is not. */
const MIN_RESULTS = 2;

type Selectors = typeof DEFAULTS;
type ItemReader = (
  item: Element,
  html: string,
  selectors: Selectors,
) => Item | undefined;

/** What an article, a post and a video have in common. */
function readItem(
  item: Element,
  html: string,
  selectors: Selectors,
  title: string | undefined,
  site: string | undefined,
): Item | undefined {
  if (!title || !site) return undefined;

  return {
    title,
    page: readSitePage(
      site,
      elementAttr(queryOne(item, "a[href]"), "href"),
      title,
    ),
    logo: readPicture(html, queryOne(item, selectors.cardMediaLogo)),
    picture: readPicture(html, queryOne(item, selectors.cardMediaPicture)),
    duration: createReader(item)(selectors.cardMediaDuration),
  };
}

/** Facebook has only numbers for some people, and they say nothing. */
function readName(author: string | undefined, site: string | undefined) {
  return author === site || /^\d+$/u.test(author ?? "") ? undefined : author;
}

/** The author and the site of "433 · Instagram", or just the site. */
function readSource(item: Element, selectors: Selectors) {
  const read = createReader(item);
  const author = read(selectors.cardStoryAuthor);

  if (author && read(selectors.cardStoryAbout)) {
    const end = author.lastIndexOf(" · ");
    if (end > 0) return [author.slice(0, end), author.slice(end + 3)];
  }

  return [author, read(selectors.cardStorySite) ?? author];
}

function readStory(item: Element, html: string, selectors: Selectors) {
  const read = createReader(item);
  const [author, site] = readSource(item, selectors);
  const title = read(selectors.cardStoryTitle, MAX_TITLE);
  const story = readItem(item, html, selectors, title, site);
  const time = queryOne(item, selectors.cardStoryTime);
  const seconds = Number(elementAttr(time, "data-ts"));

  return (
    story && {
      ...story,
      author: readName(author, site),
      age: elementText(time),
      publishedAt:
        seconds > 0 && seconds < MAX_SECONDS
          ? new Date(seconds * 1_000).toISOString()
          : undefined,
      note: calmText(read(selectors.cardStoryNote)),
      comment: read(selectors.cardStoryComment, MAX_TITLE),
    }
  );
}

/** "YouTube · NBC Sports": the site is first here. */
function readVideoOf(
  item: Element,
  html: string,
  selectors: Selectors,
  title: string,
  source: string,
) {
  const read = createReader(item);
  const [site, ...author] = read(source)?.split(" · ") ?? [];
  const video = readItem(
    item,
    html,
    selectors,
    read(title, MAX_TITLE),
    site || undefined,
  );
  return (
    video && {
      ...video,
      author: readName(author.join(" · ") || undefined, site),
    }
  );
}

function readVideo(item: Element, html: string, selectors: Selectors) {
  const { cardVideoSource, cardVideoTime, cardVideoTitle } = selectors;
  const video = readVideoOf(
    item,
    html,
    selectors,
    cardVideoTitle,
    cardVideoSource,
  );
  return video && { ...video, age: createReader(item)(cardVideoTime) };
}

function readClip(item: Element, html: string, selectors: Selectors) {
  const { cardClipSource, cardClipTitle } = selectors;
  return readVideoOf(item, html, selectors, cardClipTitle, cardClipSource);
}

function findBlock(item: Element, { cardMediaBlock }: Selectors) {
  let block = item.parent;
  while (block && !(isElement(block) && matches(block, cardMediaBlock))) {
    block = block.parent;
  }
  return block && isElement(block) ? block : undefined;
}

function readTitle(block: Element, selectors: Selectors) {
  const cluster = queryOne(block, selectors.cardMediaCluster);
  return (
    createReader(block)(selectors.cardMediaTitle) ??
    shortText(
      elementAttr(cluster, "data-attrid")?.split("/").slice(3).join("/"),
    )
  );
}

/** All items of a sort, one card for each block of the page that has some. */
function readCards(
  document: Document,
  html: string,
  selectors: Selectors,
  itemSelector: string,
  read: ItemReader,
  kindOf: (block: Element) => Kind,
): EngineCard[] {
  const blocks = new Map<Element, Item[]>();

  for (const element of queryAll(document, itemSelector)) {
    const block = findBlock(element, selectors);
    if (!block) continue;

    const items = blocks.get(block) ?? [];
    if (items.length === MAX_ITEMS) continue;
    const item = read(element, html, selectors);
    if (item && !items.some(({ title }) => title === item.title)) {
      blocks.set(block, [...items, item]);
    }
  }

  return [...blocks].map(([block, items]) => {
    const kind = kindOf(block);
    const { after = 0 } = placeCard(document, block, selectors);
    return {
      kind,
      title: readTitle(block, selectors),
      items,
      after: kind === "news" ? after : Math.max(after, MIN_RESULTS),
    };
  });
}

/** What others report, write and film about the subject of the search. */
export function readGoogleMedia(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard[] {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const readAll = (
    itemSelector: string,
    read: ItemReader,
    kindOf: (block: Element) => Kind,
  ) => readCards(document, html, selectors, itemSelector, read, kindOf);

  return [
    ...readAll(selectors.cardStory, readStory, (block) =>
      queryOne(block, selectors.cardArticle) ? "news" : "posts",
    ),
    ...readAll(selectors.cardVideo, readVideo, () => "videos"),
    ...readAll(selectors.cardClip, readClip, () => "clips"),
  ];
}
