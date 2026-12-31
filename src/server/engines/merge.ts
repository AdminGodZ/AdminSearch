// Merging result lists from several engines with weighted reciprocal rank
// fusion: score(d) = sum over engines e of weight_e / (k + rank_e(d)).
// Results are deduplicated by normalized URL.

import { resultKey } from "./hidden-links.ts";
import type { EngineId, EngineResult } from "./types.ts";

export const RRF_K = 60;

export type RankedList = {
  engine: EngineId;
  weight: number;
  results: EngineResult[];
};

export type MergedResult = EngineResult & {
  /** Engines that returned this result, best rank first. */
  engines: EngineId[];
  /** Fused score; only meaningful relative to other results of one merge. */
  score: number;
  /** Best (lowest) 1-based rank across engines. */
  bestRank: number;
};

type Candidate = MergedResult & {
  key: string;
  firstSeen: number;
  sourceWeight: number;
  engineRanks: Map<EngineId, number>;
};

function preferUrl(current: string, next: string) {
  // Prefer https when two engines disagree only on the scheme.
  return current.startsWith("http:") && next.startsWith("https:")
    ? next
    : current;
}

export function mergeRankedLists(
  lists: RankedList[],
  { k = RRF_K }: { k?: number } = {},
): MergedResult[] {
  const byKey = new Map<string, Candidate>();
  let order = 0;

  for (const list of lists) {
    const seenInList = new Set<string>();

    list.results.forEach((result, index) => {
      const key = resultKey(result);

      // An engine listing the same page twice only counts once.
      if (!key || seenInList.has(key)) {
        return;
      }

      seenInList.add(key);
      const rank = index + 1;
      const contribution = list.weight / (k + rank);
      const existing = byKey.get(key);

      if (!existing) {
        byKey.set(key, {
          ...result,
          engines: [list.engine],
          score: contribution,
          bestRank: rank,
          key,
          firstSeen: order++,
          sourceWeight: contribution,
          engineRanks: new Map([[list.engine, rank]]),
        });
        return;
      }

      existing.score += contribution;
      existing.engineRanks.set(list.engine, rank);
      existing.bestRank = Math.min(existing.bestRank, rank);
      if (existing.imageUrl && result.imageUrl) {
        existing.imageUrl = preferUrl(existing.imageUrl, result.imageUrl);
        existing.resolution ??= result.resolution;
        if (contribution > existing.sourceWeight) existing.url = result.url;
      } else {
        existing.url = preferUrl(existing.url, result.url);
      }
      existing.publishedAt ??= result.publishedAt;
      existing.thumbnailUrl ??= result.thumbnailUrl;
      existing.author ??= result.author;
      existing.duration ??= result.duration;
      existing.source ??= result.source;
      existing.views ??= result.views;
      existing.rating ??= result.rating;
      existing.facts ??= result.facts;
      existing.quote ??= result.quote;
      existing.picture ??= result.picture;
      existing.links ??= result.links;

      // Title and snippet come from the engine that ranked the page highest;
      // a missing snippet is filled from any engine.
      if (contribution > existing.sourceWeight) {
        existing.sourceWeight = contribution;
        existing.title = result.title || existing.title;
        existing.snippet = result.snippet ?? existing.snippet;
      } else if (!existing.snippet && result.snippet) {
        existing.snippet = result.snippet;
      }
    });
  }

  return [...byKey.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.engineRanks.size - a.engineRanks.size ||
        a.firstSeen - b.firstSeen,
    )
    .map(
      ({
        key: _key,
        firstSeen: _f,
        sourceWeight: _w,
        engineRanks,
        ...rest
      }) => ({
        ...rest,
        engines: [...engineRanks.entries()]
          .sort((a, b) => a[1] - b[1])
          .map(([engine]) => engine),
      }),
    );
}
