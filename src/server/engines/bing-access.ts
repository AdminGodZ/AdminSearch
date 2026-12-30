// Bing's cookies from a visit by the real browser.
//
// Bing answers a client that never ran its pages with filler (see
// bing-relevance.ts), and cookies it hands to a plain HTTP client do not
// change that. With the cookies of one browser visit to the home page the
// same plain requests are answered properly. Live checks from a data center
// address (2026-12-30): 17 of 17 searches with them, 0 of 17 without.
//
// So the browser opens the home page once, and every search stays a fast
// plain request. The visit always runs in the background: a search that
// comes before it is done goes out without the cookies, as it does when no
// browser is configured. Only the home page is visited; a check made for
// people is never answered.

import { browserLaneAvailable } from "./browser.ts";
import type { EngineHttpRequest, EngineHttpResponse } from "./types.ts";

const HOME_URL = "https://www.bing.com/";
/** Bing's shortest-lived cookie of a visit expires after two hours. */
const LIFETIME_MS = 110 * 60_000;
/** From this age on a search renews the cookies while it still uses them. */
const RENEW_AFTER_MS = 90 * 60_000;
/** Shortest time between two visits, whatever the first one brought. */
const VISIT_INTERVAL_MS = 5 * 60_000;
/** Searches in a row without a usable page before the cookies are dropped. */
const MAX_UNANSWERED = 3;

/** Shared by all tabs of a process. */
export type BingAccess = {
  cookies?: Record<string, string>;
  obtainedAt: number;
  /** Searches sent with the cookies since the last usable page. */
  unanswered: number;
  nextVisitAt: number;
  visit?: Promise<void>;
};

type FetchPage = (request: EngineHttpRequest) => Promise<EngineHttpResponse>;

export function createBingAccess(): BingAccess {
  return { obtainedAt: 0, unanswered: 0, nextVisitAt: 0 };
}

/** Visits the home page unless a visit is running or was made just now. */
export function visitBing(
  access: BingAccess,
  fetchPage: FetchPage,
  onCheck?: (outcome: string) => void,
  now: () => number = Date.now,
): Promise<void> {
  if (access.visit) return access.visit;
  const started = now();
  if (started < access.nextVisitAt) return Promise.resolve();
  access.nextVisitAt = started + VISIT_INTERVAL_MS;

  const visit = fetchPage({
    method: "GET",
    url: HOME_URL,
    browser: { cookies: true },
  })
    .then((response) => {
      if (response.status !== 200 || !response.cookies?.MUID) {
        throw new Error("no cookies");
      }

      access.cookies = response.cookies;
      access.obtainedAt = now();
      access.unanswered = 0;
      onCheck?.(`passed, browser visit took ${now() - started} ms`);
    })
    // The next search after the interval tries again.
    .catch(() => onCheck?.("failed, the browser visit brought no cookies"))
    .finally(() => {
      access.visit = undefined;
    });
  access.visit = visit;
  return visit;
}

/**
 * Called before every search. Keeps the cookies current without making the
 * search wait.
 */
export function prepareBingAccess(
  access: BingAccess,
  fetchPage: FetchPage,
  onCheck?: (outcome: string) => void,
  now: () => number = Date.now,
) {
  if (!browserLaneAvailable()) return;
  const age = now() - access.obtainedAt;

  if (age >= LIFETIME_MS || access.unanswered >= MAX_UNANSWERED) {
    access.cookies = undefined;
  }

  if (access.cookies) access.unanswered += 1;

  if (!access.cookies || age >= RENEW_AFTER_MS) {
    void visitBing(access, fetchPage, onCheck, now);
  }
}

/** Called for every usable page: the cookies still work. */
export function confirmBingAccess(access: BingAccess, resultCount: number) {
  if (resultCount > 0) access.unanswered = 0;
}
