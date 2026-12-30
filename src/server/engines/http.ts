// Upstream HTTP for engines. Every engine request goes through impit, which
// reproduces a real Chrome TLS and HTTP/2 fingerprint. Plain Node fetch is
// never used for engine traffic: it is trivially fingerprinted.
//
// One fixed browser profile for the whole process (no user-agent rotation),
// one impit client per engine so each engine keeps its own cookie jar and
// its own keep-alive connection pool.

import type { Impit } from "impit";
import { Cookie, CookieJar } from "tough-cookie";

import { discardBody, readLimitedBody } from "../response-body.ts";
import type {
  EngineHttpRequest,
  EngineHttpResponse,
  EngineId,
} from "./types.ts";

// Pinned to a current Chrome: the bare "chrome" alias is an old release
// (124) that Brave already treats as suspicious.
// impit itself is pinned to 0.14.10 in package.json: with the same profile,
// Brave's web search answers 0.14.11 and 0.14.12 with HTTP 429 (2026-12-30).
// Try `npm run engines -- "rust" --engines brave` before updating it.
const BROWSER_PROFILE = "chrome157";
const DEFAULT_ACCEPT_LANGUAGE = "en-US,en;q=0.9";
/**
 * For requests that a page's own script would send. impit adds the headers
 * of opening a page to every request. Two of them never go with a script's
 * request, and Brave's firewall answers that mix with HTTP 403, DuckDuckGo
 * with 202 or 403. impit leaves out a header that is set to "".
 */
export const SCRIPT_REQUEST_HEADERS = {
  accept: "*/*",
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
  "sec-fetch-user": "",
  "upgrade-insecure-requests": "",
  priority: "u=1, i",
};
const DEFAULT_TIMEOUT_MS = 6_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
// Browsers bound their jars too (RFC 6265: at least 50 cookies per domain,
// 4096 bytes each). Without a limit, a site that keeps adding cookies makes
// the header outgrow what its own servers accept, and the engine then stays
// refused until the process restarts.
const MAX_COOKIES = 50;
const MAX_COOKIE_BYTES = 4096;

type EngineClient = {
  impit: Impit;
  jar: CookieJar;
};

// Process-wide like the engine runtime in index.ts: the app can load this
// module more than once, and every copy must use the same cookie jars.
const clientsKey = Symbol.for("adminsearch.engine-http-clients");
const processWide = globalThis as typeof globalThis & {
  [clientsKey]?: Map<EngineId, Promise<EngineClient>>;
};
processWide[clientsKey] ??= new Map();
const clients = processWide[clientsKey];

async function createClient(): Promise<EngineClient> {
  // Imported lazily so parser tests and type-only users never load the
  // native addon.
  const { Impit } = await import("impit");
  const jar = new CookieJar();
  const impit = new Impit({
    browser: BROWSER_PROFILE,
    cookieJar: jar,
    followRedirects: false,
    timeout: DEFAULT_TIMEOUT_MS,
  });

  return { impit, jar };
}

function getClient(engine: EngineId) {
  let client = clients.get(engine);

  if (!client) {
    client = createClient();
    client.catch(() => clients.delete(engine));
    clients.set(engine, client);
  }

  return client;
}

let anonymousClient: Promise<Impit> | undefined;

/**
 * One GET with the engines' browser fingerprint and none of their cookies,
 * for suggestions. Redirects are returned, not followed.
 */
export async function browserFetch(
  url: URL,
  { accept, signal }: { accept: string; signal: AbortSignal },
) {
  anonymousClient ??= import("impit").then(
    ({ Impit }) =>
      new Impit({ browser: BROWSER_PROFILE, followRedirects: false }),
  );
  anonymousClient.catch(() => {
    anonymousClient = undefined;
  });

  return (await anonymousClient).fetch(url.href, {
    method: "GET",
    headers: { ...SCRIPT_REQUEST_HEADERS, accept },
    signal,
    timeout: DEFAULT_TIMEOUT_MS,
    redirect: "manual",
  });
}

/** Drops oversized cookies, then the oldest ones above the limit. */
async function trimCookies({ store }: CookieJar) {
  const isOversized = ({ key, value }: Cookie) =>
    Buffer.byteLength(key) + Buffer.byteLength(value) > MAX_COOKIE_BYTES;
  // In the order they were created.
  const cookies = await store.getAllCookies();
  const kept = cookies.filter((cookie) => !isOversized(cookie));
  const dropped = [
    ...cookies.filter(isOversized),
    ...kept.slice(0, Math.max(0, kept.length - MAX_COOKIES)),
  ];

  for (const { domain, path, key } of dropped) {
    await store.removeCookie(domain ?? "", path ?? "/", key);
  }
}

/** A cookie as tough-cookie serializes it. Values are credentials: never log. */
export type StoredCookie = Record<string, unknown>;

function isLive(cookie: Cookie, now: number) {
  return (cookie.expiryTime() ?? Number.POSITIVE_INFINITY) > now;
}

/** Unexpired cookies with one of `names` from an engine's jar. */
export async function exportEngineCookies(
  engine: EngineId,
  names: readonly string[],
): Promise<StoredCookie[]> {
  const { jar } = await getClient(engine);
  const now = Date.now();
  const cookies = await jar.store.getAllCookies();
  return cookies
    .filter((cookie) => names.includes(cookie.key) && isLive(cookie, now))
    .map((cookie) => cookie.toJSON() as StoredCookie);
}

/**
 * Puts stored cookies with one of `names` into an engine's jar, unless the
 * jar already holds a cookie of that name (a newer one from this process).
 * Returns how many were added.
 */
export async function importEngineCookies(
  engine: EngineId,
  cookies: readonly unknown[],
  names: readonly string[],
): Promise<number> {
  const { jar } = await getClient(engine);
  const now = Date.now();
  const present = new Set(
    (await jar.store.getAllCookies()).map((cookie) => cookie.key),
  );
  let added = 0;

  for (const value of cookies) {
    const cookie = Cookie.fromJSON(value);

    if (
      !cookie?.domain ||
      !cookie.path ||
      !names.includes(cookie.key) ||
      present.has(cookie.key) ||
      !isLive(cookie, now)
    ) {
      continue;
    }

    await jar.store.putCookie(cookie);
    present.add(cookie.key);
    added += 1;
  }

  return added;
}

export type EngineFetchOptions = {
  acceptLanguage?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /**
   * Called immediately before every request goes out, redirect hops
   * included; throwing stops the fetch. The aggregator uses it to send
   * nothing once the engine was suspended engine-wide.
   */
  checkAdmission?: () => void;
};

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function serializeCookies(cookies: Record<string, string> | undefined) {
  return cookies
    ? Object.entries(cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join("; ")
    : "";
}

export async function engineFetch(
  engine: EngineId,
  request: EngineHttpRequest,
  options: EngineFetchOptions = {},
): Promise<EngineHttpResponse> {
  const { impit, jar } = await getClient(engine);
  const baseHeaders: Record<string, string> = {
    "accept-language": options.acceptLanguage ?? DEFAULT_ACCEPT_LANGUAGE,
  };

  for (const [name, value] of Object.entries(request.headers ?? {})) {
    baseHeaders[name.toLowerCase()] = value;
  }

  const requestCookies = [baseHeaders.cookie, serializeCookies(request.cookies)]
    .filter(Boolean)
    .join("; ");
  delete baseHeaders.cookie;
  const target = new URL(request.url);
  const originHost = target.host;

  // impit calls every page one that was opened directly ("none"). No browser
  // says that and names the page it came from at the same time.
  if (baseHeaders.referer) {
    const from = new URL(baseHeaders.referer);
    baseHeaders["sec-fetch-site"] ??=
      from.origin === target.origin
        ? "same-origin"
        : siteOf(from.hostname) === siteOf(target.hostname)
          ? "same-site"
          : "cross-site";
  }

  let url = request.url;
  let method = request.method;
  let body: string | undefined;

  if (method === "POST" && request.form) {
    body = new URLSearchParams(request.form).toString();
    baseHeaders["content-type"] ??= "application/x-www-form-urlencoded";
  } else if (method === "POST" && request.json !== undefined) {
    body = JSON.stringify(request.json);
    baseHeaders["content-type"] ??= "application/json";
  }

  // Redirects are followed here rather than by impit: impit would resend a
  // fixed Cookie header on every hop and ignore cookies set along the way.
  // Each hop rebuilds the header from the jar, and per-request cookies only
  // go to the host they were meant for. Only same-site https redirects are
  // followed; anything else comes back as the 3xx response itself, so an
  // upstream can never steer engine traffic to another site.
  for (let hop = 0; ; hop += 1) {
    const headers = { ...baseHeaders };

    if (body === undefined) {
      delete headers["content-type"];
    }

    if (requestCookies && new URL(url).host === originHost) {
      headers.cookie = mergeCookieHeader(
        await jar.getCookieString(url),
        requestCookies,
      );
    }

    options.checkAdmission?.();
    const response = await impit.fetch(url, {
      method,
      headers,
      body,
      signal: options.signal,
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      redirect: "manual",
    });
    await trimCookies(jar);
    const location = response.headers.get("location");
    const next =
      !request.keepRedirect &&
      REDIRECT_STATUSES.has(response.status) &&
      location
        ? resolveRedirect(url, location)
        : undefined;

    if (next) {
      await discardBody(response.body);

      if (hop >= MAX_REDIRECTS) {
        throw new Error(`too many redirects (last: ${url})`);
      }

      url = next;

      if (
        response.status === 303 ||
        (method === "POST" &&
          response.status !== 307 &&
          response.status !== 308)
      ) {
        method = "GET";
        body = undefined;
      }

      continue;
    }

    const bytes = await readLimitedBody(response.body, MAX_BODY_BYTES);

    return {
      status: response.status,
      url,
      headers: response.headers,
      body: response.decodeBuffer(bytes),
    };
  }
}

/** Last two hostname labels; every engine lives on a plain .com domain. */
function siteOf(hostname: string) {
  return hostname.toLowerCase().split(".").slice(-2).join(".");
}

/**
 * Returns the absolute redirect target when it may be followed: same site as
 * the current URL and no https -> http downgrade. Otherwise undefined.
 */
export function resolveRedirect(current: string, location: string) {
  let from: URL;
  let to: URL;

  try {
    from = new URL(current);
    to = new URL(location, from);
  } catch {
    return undefined;
  }

  if (to.protocol !== "https:" && to.protocol !== from.protocol) {
    return undefined;
  }

  if (to.protocol !== "https:" && to.protocol !== "http:") {
    return undefined;
  }

  return siteOf(to.hostname) === siteOf(from.hostname) ? to.href : undefined;
}

/**
 * Combines two Cookie header values. Cookies in `override` win over
 * same-named cookies in `base`.
 */
export function mergeCookieHeader(base: string, override: string) {
  const cookies = new Map<string, string>();

  for (const part of `${base};${override}`.split(";")) {
    const trimmed = part.trim();
    const separator = trimmed.indexOf("=");

    if (separator > 0) {
      cookies.set(trimmed.slice(0, separator).trim(), trimmed);
    }
  }

  return [...cookies.values()].join("; ");
}

/** Accept-Language header for a query language such as "de" or "de-CH". */
export function acceptLanguageFor(language: string | undefined) {
  if (!language) {
    return DEFAULT_ACCEPT_LANGUAGE;
  }

  const [base] = language.split("-");

  if (base === "en") {
    return language === "en" ? DEFAULT_ACCEPT_LANGUAGE : `${language},en;q=0.9`;
  }

  return base === language
    ? `${language},en;q=0.8`
    : `${language},${base};q=0.9,en;q=0.8`;
}
