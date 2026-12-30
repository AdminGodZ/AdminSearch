// Each tab has independent parser sessions, provider health and result caches.
// Reuse the HTTP connection pool for the same upstream across tabs.
// Keep the registries process-wide so server routes share in-flight searches.
// Brave's passes and Bing's cookies are process-wide too: they are valid on
// every tab.
import type { SearchTab } from "../../features/search/types.ts";
import { bingEngine, bingImages, bingNews, bingVideos } from "./bing.ts";
import { type BingAccess, createBingAccess, visitBing } from "./bing-access.ts";
import type { BingSession } from "./bing-shared.ts";
import { type BraveSession, braveEngine } from "./brave.ts";
import { browserLaneAvailable, engineFetchWithBrowser } from "./browser.ts";
import { duckduckgoEngine } from "./duckduckgo.ts";
import { braveImages, duckduckgoImages, startpageImages } from "./images.ts";
import { MetaSearch, type MetaSearchConfig } from "./metasearch.ts";
import { braveNews, duckduckgoNews, startpageNews } from "./news.ts";
import { startpageEngine } from "./startpage.ts";
import type { Engine, EngineId } from "./types.ts";
import { braveVideos, duckduckgoVideos, startpageVideos } from "./videos.ts";

export { ENGINE_IDS, isEngineId } from "../../lib/search-providers.ts";

const adapters = {
  all: [duckduckgoEngine, braveEngine, startpageEngine, bingEngine],
  images: [duckduckgoImages, braveImages, startpageImages, bingImages],
  videos: [duckduckgoVideos, braveVideos, startpageVideos, bingVideos],
  news: [duckduckgoNews, braveNews, startpageNews, bingNews],
} satisfies Record<SearchTab, { id: EngineId }[]>;

const registryKey = Symbol.for("adminsearch.registries");
const runtimeKey = Symbol.for("adminsearch.engine-runtime");
/** State shared by all tabs of one process; tests make their own. */
export type EngineRuntime = { brave: BraveSession; bing: BingAccess };
type GlobalWithSearch = typeof globalThis & {
  [registryKey]?: Partial<Record<SearchTab, MetaSearch>>;
  [runtimeKey]?: EngineRuntime;
};

export function createEngineRuntime(): EngineRuntime {
  return { brave: braveEngine.createSession(), bing: createBingAccess() };
}

// On globalThis like the registries: the app can load this module twice.
function getRuntime() {
  const store = globalThis as GlobalWithSearch;
  store[runtimeKey] ??= createEngineRuntime();
  return store[runtimeKey];
}

/** Brave's and Bing's access is one per process, not one per tab. */
function withSharedSessions(
  engines: Engine<unknown>[],
  runtime: EngineRuntime,
): Engine<unknown>[] {
  return engines.map((engine) => {
    if (engine.id === "brave") {
      return { ...engine, createSession: () => runtime.brave };
    }

    if (engine.id === "bing") {
      return {
        ...engine,
        // Page offsets stay with their tab. News keeps no session at all.
        createSession: () => {
          const session = engine.createSession() as BingSession | undefined;
          return session && { ...session, access: runtime.bing };
        },
      };
    }

    return engine;
  });
}

/** One tab's registry. `overrides` is for tests (for example `fetch`). */
export function createTabSearch(
  tab: SearchTab,
  runtime: EngineRuntime,
  overrides: Partial<MetaSearchConfig> = {},
) {
  return new MetaSearch({
    engines: withSharedSessions(adapters[tab], runtime),
    label: tab,
    // Plain HTTP, except for requests an engine marks for the browser lane.
    fetch: engineFetchWithBrowser,
    cacheEntries: tab === "all" ? 500 : tab === "news" ? 200 : 100,
    ...overrides,
  });
}

export function getSearchEngines(tab: SearchTab) {
  const store = globalThis as GlobalWithSearch;
  store[registryKey] ??= {};
  const registries = store[registryKey];
  registries[tab] ??= createTabSearch(tab, getRuntime());
  return registries[tab];
}

export const getMetaSearch = () => getSearchEngines("all");
export const getImageSearch = () => getSearchEngines("images");
export type { MergedResult } from "./merge.ts";
export type { EngineRun, MetaSearchResult } from "./metasearch.ts";
export type { EngineId, EngineQuery } from "./types.ts";

/** Lets the first page load go ahead of the browser. */
const WARM_UP_DELAY_MS = 1_000;
const WARM_UP_TIMEOUT_MS = 15_000;

/**
 * Gets Bing's cookies ahead of the first search. Called once when the
 * server starts, which on a host that lets idle apps sleep is also when
 * someone opens the page.
 */
export function warmUpEngines() {
  if (!browserLaneAvailable()) return;

  setTimeout(() => {
    void visitBing(
      getRuntime().bing,
      (request) =>
        engineFetchWithBrowser("bing", request, {
          timeoutMs: WARM_UP_TIMEOUT_MS,
        }),
      (outcome) =>
        console.info(`[engines] bing: automated check ${outcome} (start)`),
    );
  }, WARM_UP_DELAY_MS).unref();
}
