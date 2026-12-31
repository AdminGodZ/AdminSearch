// Results whose address Google keeps to itself (see google-links.ts) link to
// /api/open on this app. The address is looked up when somebody opens one:
// the visitor's browser never talks to Google, and Google only hears of the
// results that are opened.
//
// The link is signed. Otherwise anybody could make this site forward to any
// page Google knows, or have it send requests to Google.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { LRUCache } from "lru-cache";

import {
  type OpenedLink,
  openGoogleLink,
} from "../../../server/engines/google-links.ts";
import {
  identifyHiddenResults,
  wholeWords,
} from "../../../server/engines/hidden-links.ts";
import type { EngineResult } from "../../../server/engines/types.ts";
import { cleanResultUrl } from "../../../server/engines/url.ts";
import { normalizeWebUrl } from "../lib/safe-url.ts";
import type { SearchResult } from "../types.ts";

export const OPEN_PATH = "/api/open";
const MAX_TITLE = 160;
const MAX_PARAM = 6_000;
const SIGNATURE_BYTES = 16;

export type HiddenResult = EngineResult & {
  hidden: NonNullable<EngineResult["hidden"]>;
};

// The page and the API route can load separate copies of this module.
const storeKey = Symbol.for("adminsearch.open-links");
const processWide = globalThis as typeof globalThis & {
  [storeKey]?: { secret: Buffer; opened: LRUCache<string, string> };
};
processWide[storeKey] ??= {
  secret: randomBytes(32),
  opened: new LRUCache({ max: 2_000, ttl: 60 * 60_000 }),
};
const store = processWide[storeKey];

function sign(payload: string) {
  return createHmac(
    "sha256",
    process.env.RESULT_LINK_SECRET?.trim() || store.secret,
  )
    .update(payload)
    .digest()
    .subarray(0, SIGNATURE_BYTES);
}

/** The path that opens a hidden result. */
export function createOpenPath({ title, url, hidden }: HiddenResult) {
  const payload = Buffer.from(
    JSON.stringify([
      hidden.link,
      hidden.length,
      url,
      [...title].slice(0, MAX_TITLE).join(""),
    ]),
  ).toString("base64url");
  const signature = sign(payload).toString("base64url");
  return `${OPEN_PATH}?r=${payload}.${signature}`;
}

/** What a browser needs to link to a page, wherever its address is known. */
export function createLink(
  result: EngineResult,
  cleanTracking: boolean,
): Pick<SearchResult, "url" | "openUrl"> {
  const url = new URL(normalizeWebUrl(result.url) ?? "about:blank");
  return {
    url: cleanTracking ? cleanResultUrl(url) : url.href,
    ...(result.hidden
      ? { openUrl: createOpenPath(result as HiddenResult) }
      : {}),
  };
}

/** The result behind the parameter `r`; undefined if it is not our own. */
export function readOpenParam(value: string | null): HiddenResult | undefined {
  if (!value || value.length > MAX_PARAM) return undefined;

  const [payload = "", signature = ""] = value.split(".");
  const given = Buffer.from(signature, "base64url");

  if (
    given.length !== SIGNATURE_BYTES ||
    !timingSafeEqual(given, sign(payload))
  ) {
    return undefined;
  }

  const [link, length, url, title] = JSON.parse(
    Buffer.from(payload, "base64url").toString("utf8"),
  );
  return { title, url, hidden: { link, length } };
}

type SiteSearch = (query: string) => Promise<EngineResult[]>;

/**
 * Finds the address of a hidden result: from Google, else with a search
 * within its site, else tells how long Google wants to be left alone.
 */
export async function openHiddenResult(
  result: HiddenResult,
  {
    searchSite,
    signal,
    open = openGoogleLink,
  }: {
    searchSite?: SiteSearch;
    signal?: AbortSignal;
    open?: typeof openGoogleLink;
  } = {},
): Promise<OpenedLink | undefined> {
  const { link } = result.hidden;
  const remembered = store.opened.get(link);

  if (remembered) return { url: remembered };

  let opened = await open(link, signal).catch(() => undefined);
  signal?.throwIfAborted();

  // Without a site there is nothing to search in.
  const site = URL.parse(result.url)?.hostname.replace(/^www\./u, "");

  if ((!opened || "waitMs" in opened) && searchSite && site) {
    const known = await searchSite(
      `${wholeWords(result.title)} site:${site}`,
    ).catch(() => []);
    const [identified] = identifyHiddenResults([result], known);

    if (identified && !identified.hidden) opened = { url: identified.url };
  }

  if (opened && "url" in opened) store.opened.set(link, opened.url);

  return opened;
}
