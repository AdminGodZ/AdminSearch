// Process-wide engine registry. The MetaSearch instance holds engine
// sessions (warm-up tokens), health and the result cache, so it lives on
// globalThis to survive Next.js dev-mode module reloads.

import { braveEngine } from "./brave.ts";
import { duckduckgoEngine } from "./duckduckgo.ts";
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

type GlobalWithMetaSearch = typeof globalThis & {
  [globalKey]?: MetaSearch;
};

export function getMetaSearch(): MetaSearch {
  const store = globalThis as GlobalWithMetaSearch;
  store[globalKey] ??= new MetaSearch({
    engines: [duckduckgoEngine, braveEngine, startpageEngine, mojeekEngine],
  });
  return store[globalKey];
}

export type { MergedResult } from "./merge.ts";
export type { EngineRun, MetaSearchResult } from "./metasearch.ts";
export type { EngineId, EngineQuery } from "./types.ts";
