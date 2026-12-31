// Each tab has independent parser sessions, provider health and result caches.
// Reuse the HTTP connection pool for the same upstream across tabs.
// Keep the registries process-wide so server routes share in-flight searches.
// Brave's passes are process-wide too: they are valid on every tab.
import type { SearchTab } from "../../features/search/types.ts";
import { bingEngine, bingImages, bingNews, bingVideos } from "./bing.ts";
import { type BraveSession, braveEngine } from "./brave.ts";
import { engineFetchWithBrowser } from "./browser.ts";
import { duckduckgoEngine } from "./duckduckgo.ts";
import { googleEngine } from "./google.ts";
import { braveImages, duckduckgoImages, startpageImages } from "./images.ts";
import { MetaSearch, type MetaSearchConfig } from "./metasearch.ts";
import { braveNews, duckduckgoNews, startpageNews } from "./news.ts";
import { startpageEngine } from "./startpage.ts";
import type { Engine, EngineId } from "./types.ts";
import { braveVideos, duckduckgoVideos, startpageVideos } from "./videos.ts";

export { ENGINE_IDS, isEngineId } from "../../lib/search-providers.ts";

const adapters = {
  all: [
    googleEngine,
    duckduckgoEngine,
    braveEngine,
    startpageEngine,
    bingEngine,
  ],
  images: [duckduckgoImages, braveImages, startpageImages, bingImages],
  videos: [duckduckgoVideos, braveVideos, startpageVideos, bingVideos],
  news: [duckduckgoNews, braveNews, startpageNews, bingNews],
} satisfies Record<SearchTab, { id: EngineId }[]>;

const registryKey = Symbol.for("adminsearch.registries");
const runtimeKey = Symbol.for("adminsearch.engine-runtime");
/** State shared by all tabs of one process; tests make their own. */
export type EngineRuntime = { brave: BraveSession };
type GlobalWithSearch = typeof globalThis & {
  [registryKey]?: Partial<Record<SearchTab, MetaSearch>>;
  [runtimeKey]?: EngineRuntime;
};

export function createEngineRuntime(): EngineRuntime {
  return { brave: braveEngine.createSession() };
}

// On globalThis like the registries: the app can load this module twice.
function getRuntime() {
  const store = globalThis as GlobalWithSearch;
  store[runtimeKey] ??= createEngineRuntime();
  return store[runtimeKey];
}

/** One proof-of-work state per engine and process, not one per tab. */
function withSharedSessions(
  engines: Engine<unknown>[],
  runtime: EngineRuntime,
): Engine<unknown>[] {
  const sessions: Partial<Record<EngineId, unknown>> = runtime;
  return engines.map((engine) =>
    engine.id in sessions
      ? { ...engine, createSession: () => sessions[engine.id] }
      : engine,
  );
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
