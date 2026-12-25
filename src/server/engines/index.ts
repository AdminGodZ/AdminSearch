// Each tab has independent parser sessions, provider health and result caches.
// Reuse the HTTP connection pool for the same upstream across tabs.
// Keep the registries process-wide so server routes share in-flight searches.
// Network-level bans, Mojeek's verification cookie, its ALTCHA state and
// Brave's passes are process-wide too: towards an upstream the app is one
// returning browser.
import type { SearchTab } from "../../features/search/types.ts";
import { bingEngine, bingImages, bingNews, bingVideos } from "./bing.ts";
import { type BraveSession, braveEngine } from "./brave.ts";
import { engineFetchWithBrowser } from "./browser.ts";
import { duckduckgoEngine } from "./duckduckgo.ts";
import {
  EngineSharedState,
  type EngineSharedStateOptions,
  type EngineStateStore,
} from "./engine-state.ts";
import {
  braveImages,
  duckduckgoImages,
  mojeekImages,
  startpageImages,
} from "./images.ts";
import { MetaSearch, type MetaSearchConfig } from "./metasearch.ts";
import {
  MOJEEK_PERSISTED_COOKIES,
  type MojeekSession,
  mojeekEngine,
} from "./mojeek.ts";
import {
  braveNews,
  duckduckgoNews,
  mojeekNews,
  startpageNews,
} from "./news.ts";
import { startpageEngine } from "./startpage.ts";
import type { Engine, EngineId } from "./types.ts";
import {
  braveVideos,
  duckduckgoVideos,
  mojeekVideos,
  startpageVideos,
} from "./videos.ts";

export { ENGINE_IDS, isEngineId } from "../../lib/search-providers.ts";

const adapters = {
  all: [
    duckduckgoEngine,
    braveEngine,
    startpageEngine,
    mojeekEngine,
    bingEngine,
  ],
  images: [
    duckduckgoImages,
    braveImages,
    startpageImages,
    mojeekImages,
    bingImages,
  ],
  videos: [
    duckduckgoVideos,
    braveVideos,
    startpageVideos,
    mojeekVideos,
    bingVideos,
  ],
  news: [duckduckgoNews, braveNews, startpageNews, mojeekNews, bingNews],
} satisfies Record<SearchTab, { id: EngineId }[]>;

const registryKey = Symbol.for("adminsearch.registries");
const runtimeKey = Symbol.for("adminsearch.engine-runtime");
export type EngineRuntime = {
  shared: EngineSharedState;
  /** Sessions that all tabs of an engine share. */
  sessions: { mojeek: MojeekSession; brave: BraveSession };
};
type GlobalWithSearch = typeof globalThis & {
  [registryKey]?: Partial<Record<SearchTab, MetaSearch>>;
  [runtimeKey]?: EngineRuntime;
};

/** State shared by all tabs of one process; tests make their own. */
export function createEngineRuntime(
  options: Omit<
    EngineSharedStateOptions,
    "persistedCookies" | "networkBanEngines"
  > = {},
): EngineRuntime {
  return {
    shared: new EngineSharedState({
      ...options,
      // Measured for Mojeek only: its 403 bans the whole network and every
      // request during the ban extends it.
      networkBanEngines: ["mojeek"],
      persistedCookies: { mojeek: MOJEEK_PERSISTED_COOKIES },
    }),
    sessions: {
      mojeek: mojeekEngine.createSession(),
      brave: braveEngine.createSession(),
    },
  };
}

// On globalThis like the registries: the app can load this module twice.
function getRuntime() {
  const store = globalThis as GlobalWithSearch;
  store[runtimeKey] ??= createEngineRuntime();
  return store[runtimeKey];
}

/**
 * Persists engine-wide bans and opt-in cookies across restarts. Without a
 * store (tests, the CLI) that state lives in memory only.
 */
export function setEngineStateStore(store: EngineStateStore | undefined) {
  getRuntime().shared.setStore(store);
}

/** One proof-of-work state per engine and process, not one per tab. */
function withSharedSessions(
  engines: Engine<unknown>[],
  runtime: EngineRuntime,
): Engine<unknown>[] {
  const sessions: Partial<Record<EngineId, unknown>> = runtime.sessions;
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
    shared: runtime.shared,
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
export type { EngineStateStore } from "./engine-state.ts";
export type { MergedResult } from "./merge.ts";
export type { EngineRun, MetaSearchResult } from "./metasearch.ts";
export type { EngineId, EngineQuery } from "./types.ts";
