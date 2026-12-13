// Each tab has independent parser sessions, provider health and result caches.
// Reuse the HTTP connection pool for the same upstream across tabs.
// Keep the registries process-wide so server routes share in-flight searches.
import type { SearchTab } from "../../features/search/types.ts";
import { bingEngine, bingImages, bingNews, bingVideos } from "./bing.ts";
import { braveEngine } from "./brave.ts";
import { duckduckgoEngine } from "./duckduckgo.ts";
import {
  braveImages,
  duckduckgoImages,
  mojeekImages,
  startpageImages,
} from "./images.ts";
import { MetaSearch } from "./metasearch.ts";
import { mojeekEngine } from "./mojeek.ts";
import {
  braveNews,
  duckduckgoNews,
  mojeekNews,
  startpageNews,
} from "./news.ts";
import { startpageEngine } from "./startpage.ts";
import type { EngineId } from "./types.ts";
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
type GlobalWithSearch = typeof globalThis & {
  [registryKey]?: Partial<Record<SearchTab, MetaSearch>>;
};

export function getSearchEngines(tab: SearchTab) {
  const store = globalThis as GlobalWithSearch;
  store[registryKey] ??= {};
  const registries = store[registryKey];
  registries[tab] ??= new MetaSearch({
    engines: adapters[tab],
    cacheEntries: tab === "all" ? 500 : tab === "news" ? 200 : 100,
  });
  return registries[tab];
}

export const getMetaSearch = () => getSearchEngines("all");
export const getImageSearch = () => getSearchEngines("images");
export type { MergedResult } from "./merge.ts";
export type { EngineRun, MetaSearchResult } from "./metasearch.ts";
export type { EngineId, EngineQuery } from "./types.ts";
