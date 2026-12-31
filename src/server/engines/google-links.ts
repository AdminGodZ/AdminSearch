// Google no longer writes the address of a result into its pages. A result
// links to "/goto?url=<token>", which leads to the address but answers only
// two links of a page at once and then two more every half a minute, for
// people and programs alike. So the address is worked out from what the page
// does tell (see hidden-links.ts), and Google is asked for it only when
// somebody opens a result whose address stays unknown.
//
// Each link also carries a puzzle: repeated squaring, a few steps, one key
// for the whole page. It unlocks the link that a browser would follow.

import { createDecipheriv, createHash } from "node:crypto";

import { webUrl } from "./fields.ts";
import { normalizeText } from "./html.ts";
import { engineFetch } from "./http.ts";
import { readSiteName } from "./site-names.ts";
import type { EngineSitePage } from "./types.ts";

export const GOOGLE_ORIGIN = "https://www.google.com";
/** The page's own script gives up after this many steps too. */
const MAX_STEPS = 1_000_000;
/** Far more than the five steps seen, far less than would block the app. */
const MAX_SOLVE_MS = 200;
/** The part of a token that is not the address, up to 127 bytes and above. */
const TOKEN_OVERHEAD = 62;
const LONG_TOKEN_OVERHEAD = 63;
/** Leads to the page of a hotel on a booking site, at once. */
const BOOKING_PATH = "/travel/lodging/clk";
/** The same for trains and flights, with the address in plain sight. */
const TRAVEL_PATHS = ["/travel/clk/tr", "/travel/clk/g"];
const OPEN_TIMEOUT_MS = 6_000;
/** What Google asks for when it does not say how long to wait. */
const DEFAULT_WAIT_MS = 30_000;

type Puzzle = {
  modulus: bigint;
  base: bigint;
  target: bigint;
  nonce: Buffer;
  sealed: Buffer;
};

function base64(value: unknown): Buffer | undefined {
  return typeof value === "string" && value.length <= 16_384
    ? Buffer.from(value, "base64")
    : undefined;
}

function toBigInt(bytes: Buffer) {
  return BigInt(`0x${bytes.toString("hex") || "0"}`);
}

/**
 * Reads the attribute `data-chal`:
 * [[2, null, [modulus, base, target, pause]], [2, nonce, sealed link]].
 */
function readPuzzle(text: string): Puzzle | undefined {
  let data: unknown;

  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }

  const [work, box] = Array.isArray(data) ? data : [];
  const numbers = Array.isArray(work) ? work.at(-1) : undefined;

  if (!Array.isArray(numbers) || !Array.isArray(box)) return undefined;

  const [modulus, base, target] = numbers.slice(0, 3).map(base64);
  const nonce = base64(box[1]);
  const sealed = base64(box[2]);

  if (
    !modulus?.length ||
    modulus.length > 512 ||
    !base?.length ||
    base.length > 512 ||
    target?.length !== 8 ||
    !nonce?.length ||
    nonce.length > 12 ||
    !sealed ||
    sealed.length <= 16
  ) {
    return undefined;
  }

  return {
    modulus: toBigInt(modulus),
    base: toBigInt(base),
    target: toBigInt(target),
    nonce: Buffer.concat([Buffer.alloc(12 - nonce.length), nonce]),
    sealed,
  };
}

function solve({ modulus, base, target }: Puzzle): Buffer | undefined {
  const one = BigInt(1);

  if (modulus <= one || base <= one || base >= modulus) return undefined;

  const deadline = performance.now() + MAX_SOLVE_MS;
  let value = base;

  for (let step = 1; step <= MAX_STEPS; step += 1) {
    value = (value * value) % modulus;

    if (BigInt.asUintN(64, value) === target) {
      const hex = value.toString(16);
      return createHash("sha256")
        .update(Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex"))
        .digest();
    }

    if (step % 256 === 0 && performance.now() > deadline) break;
  }

  return undefined;
}

/**
 * Unlocks the links of one page. They share their puzzle, so it is solved
 * once. Returns undefined for anything that does not work out; the link as
 * written in the page is then still good for a visit.
 */
export function createLinkUnlocker() {
  const keys = new Map<string, Buffer | undefined>();

  return (challenge: string | undefined): string | undefined => {
    const puzzle = challenge ? readPuzzle(challenge) : undefined;

    if (!puzzle) return undefined;

    const id = [puzzle.modulus, puzzle.base, puzzle.target].join(":");

    if (!keys.has(id)) {
      // A page has one puzzle; many different ones would only cost time.
      if (keys.size >= 3) return undefined;
      keys.set(id, solve(puzzle));
    }

    const key = keys.get(id);

    if (!key) return undefined;

    try {
      const decipher = createDecipheriv("aes-256-gcm", key, puzzle.nonce);
      decipher.setAuthTag(puzzle.sealed.subarray(-16));
      return Buffer.concat([
        decipher.update(puzzle.sealed.subarray(0, -16)),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      return undefined;
    }
  };
}

export type GoogleLink =
  /** An address in plain sight, as Google's own sites still have. */
  { url: string } | { link: string; length: number };

/** The token of a "/goto" link: 08 01 12, its size, then that many bytes. */
function addressLength(token: string): number | undefined {
  const bytes = Buffer.from(token, "base64url");
  let size = 0;
  let position = 3;

  if (bytes.length < 5 || bytes.toString("hex", 0, 3) !== "080112") {
    return undefined;
  }

  for (let shift = 0; shift <= 14; shift += 7) {
    const byte = bytes[position++] ?? 0;
    size |= (byte & 0x7f) << shift;

    if (byte < 0x80) {
      const length = size - TOKEN_OVERHEAD;
      // One more byte is needed to write down a length above 127.
      return length > 127 ? size - LONG_TOKEN_OVERHEAD : length;
    }
  }

  return undefined;
}

/**
 * The address in the data of a booking link. Its length stands before it, in
 * one byte up to 127 and else in two, the lower half first.
 */
function readPackedAddress(data: string | null) {
  const bytes = Buffer.from(data ?? "", "base64url");
  const start = bytes.indexOf("http");
  const high = bytes[start - 1];
  const low = bytes[start - 2];
  if (start < 2 || high === undefined || low === undefined) return undefined;

  const length = low < 0x80 ? high : (low & 0x7f) | (high << 7);
  return webUrl(bytes.toString("utf8", start, start + length));
}

/** What a result's link says about its address; undefined for other links. */
export function readGoogleLink(href: string): GoogleLink | undefined {
  const url = webUrl(href, GOOGLE_ORIGIN);

  if (!url) return undefined;
  if (url.origin !== GOOGLE_ORIGIN) return { url: url.href };

  if (url.pathname === "/url") {
    const target = webUrl(url.searchParams.get("url") ?? undefined);
    return target ? { url: target.href } : undefined;
  }

  if (TRAVEL_PATHS.includes(url.pathname)) {
    const target =
      readPackedAddress(url.searchParams.get("w")) ??
      readPackedAddress(url.searchParams.get("pc"));
    return target ? { url: target.href } : undefined;
  }

  // It says nothing about the address, not even its length.
  if (url.pathname === BOOKING_PATH) return { link: url.href, length: 0 };
  if (url.pathname !== "/goto") return undefined;

  const token = url.searchParams.get("url");
  const length = token ? addressLength(token) : undefined;

  return length !== undefined && length > "http://a.b".length
    ? { link: url.href, length }
    : undefined;
}

/** A site that is only named, and Google's link to `title` on it. */
export function readSitePage(
  site: string,
  href: string | undefined,
  title: string,
  /** The address of the site, if Google tells it somewhere else. */
  home = readSiteName(site),
): EngineSitePage {
  const target = readGoogleLink(href ?? "");
  if (!target) return { site };
  return {
    site,
    result:
      "url" in target
        ? { title, url: target.url }
        : { title, url: home?.href ?? "", hidden: target },
  };
}

/** "kronenhalle.com" */
const HOST = /^(?:[a-z\d-]+\.)+[a-z]{2,}$/iu;

/** The same for a site that may be called like its address. */
export function readNamedPage(
  site: string,
  href: string | undefined,
  title: string,
): EngineSitePage {
  const home = HOST.test(site) ? webUrl(`https://${site}/`) : undefined;
  return home
    ? readSitePage(site.replace(/^www\./iu, ""), href, title, home)
    : readSitePage(site, href, title);
}

/** What a link to another search on Google looks for. */
export function readGoogleQuery(href: string | undefined) {
  const url = webUrl(href, GOOGLE_ORIGIN);
  return url?.origin === GOOGLE_ORIGIN && url.pathname === "/search"
    ? normalizeText(url.searchParams.get("q"))
    : undefined;
}

/** Google adds its own marker to the addresses of shops. */
function withoutMarker(url: URL) {
  if (!url.searchParams.has("srsltid")) return url.href;
  const kept = url.search
    .slice(1)
    .split("&")
    .filter((part) => !part.startsWith("srsltid="));
  url.search = kept.join("&");
  return url.href;
}

export type OpenedLink =
  | { url: string }
  /** Google opens the next links of the page only after this time. */
  | { waitMs: number };

/** Asks Google where a hidden link leads, as a click on it would. */
export async function openGoogleLink(
  link: string,
  signal?: AbortSignal,
  fetchPage: typeof engineFetch = engineFetch,
): Promise<OpenedLink | undefined> {
  const url = webUrl(link);

  if (
    url?.origin !== GOOGLE_ORIGIN ||
    !["/goto", BOOKING_PATH].includes(url.pathname)
  ) {
    return undefined;
  }

  const timeout = AbortSignal.timeout(OPEN_TIMEOUT_MS);
  const response = await fetchPage(
    "google",
    {
      method: "GET",
      url: url.href,
      headers: { referer: `${GOOGLE_ORIGIN}/` },
      keepRedirect: true,
    },
    {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      timeoutMs: OPEN_TIMEOUT_MS,
    },
  );
  const target = webUrl(response.headers.get("location") ?? undefined);

  if (response.status >= 300 && response.status < 400) {
    // Anything on Google itself is its CAPTCHA, not a result.
    return target && target.origin !== GOOGLE_ORIGIN
      ? { url: withoutMarker(target) }
      : undefined;
  }

  if (response.status !== 200) return undefined;

  const wait = Number(
    /"?delayMillis"?\s*[:=,]\s*"?(\d{1,6})/u.exec(response.body)?.[1],
  );
  return { waitMs: wait > 0 ? Math.min(wait, 120_000) : DEFAULT_WAIT_MS };
}
