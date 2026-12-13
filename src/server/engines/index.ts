// Process-wide engine registry. The MetaSearch instance holds engine
// sessions (warm-up tokens), health and the result cache, so it lives on
// globalThis to survive Next.js dev-mode module reloads.

import { braveEngine } from "./brave.ts";
import { duckduckgoEngine } from "./duckduckgo.ts";
import { engineFetch, resetEngineClient } from "./http.ts";
import {
  braveImages,
  duckduckgoImages,
  mojeekImages,
  startpageImages,
} from "./images.ts";
import { MetaSearch } from "./metasearch.ts";
import { mojeekEngine } from "./mojeek.ts";
import { startpageEngine } from "./startpage.ts";
import type { EngineId } from "./types.ts";

export const ENGINE_IDS = [
  "duckduckgo",
  "brave",
  "startpage",
  "mojeek",
] as const satisfies readonly EngineId[];

export function isEngineId(value: string): value is EngineId {
  return (ENGINE_IDS as readonly string[]).includes(value);
}

const globalKey = Symbol.for("adminsearch.metasearch");
const imageKey = Symbol.for("adminsearch.images");

type GlobalWithMetaSearch = typeof globalThis & {
  [globalKey]?: MetaSearch;
  [imageKey]?: MetaSearch;
};

export function getMetaSearch(): MetaSearch {
  const store = globalThis as GlobalWithMetaSearch;
  store[globalKey] ??= new MetaSearch({
    engines: [duckduckgoEngine, braveEngine, startpageEngine, mojeekEngine],
  });
  return store[globalKey];
}

/** Separate result caches, parsing state and health for image and web searches. */
export function getImageSearch(): MetaSearch {
  const store = globalThis as GlobalWithMetaSearch;
  store[imageKey] ??= new MetaSearch({
    engines: [duckduckgoImages, braveImages, startpageImages, mojeekImages],
    fetch: (id, request, options) =>
      engineFetch(`images:${id}`, request, options),
    resetClient: (id) => resetEngineClient(`images:${id}`),
    cacheEntries: 100,
  });
  return store[imageKey];
}

export type { MergedResult } from "./merge.ts";
export type { EngineRun, MetaSearchResult } from "./metasearch.ts";
export type { EngineId, EngineQuery } from "./types.ts";
