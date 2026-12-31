import { createHash } from "node:crypto";

import { rankResultsByEngineConsensus } from "@/features/search/lib/result-engines";
import { normalizeWebUrl } from "@/features/search/lib/safe-url";
import {
  createLink,
  createOpenPath,
  type HiddenResult,
} from "@/features/search/server/open-link";
import type { PageResult } from "@/features/search/server/search-pagination";
import type { SearchResult, SearchTab } from "@/features/search/types";
import { isEngineId } from "@/lib/search-providers";
import { resultKey } from "@/server/engines/hidden-links";
import { cleanResultUrl } from "@/server/engines/url";

/** A single, typed boundary from the engine registry to the public API. */
export function transformResults(
  items: readonly PageResult[],
  tab: SearchTab,
  cleanTracking: boolean,
): SearchResult[] {
  const results: SearchResult[] = [];
  const kind = tab === "images" ? "image" : tab === "videos" ? "video" : "web";
  for (const item of items) {
    const link = normalizeWebUrl(item.url);
    if (!link || typeof item.title !== "string" || !item.title.trim()) continue;
    const source = new URL(link);
    const imageUrl =
      kind === "image" ? normalizeWebUrl(item.imageUrl) : undefined;
    if (kind === "image" && !imageUrl) continue;
    const engines = Array.isArray(item.engines)
      ? item.engines.filter(isEngineId)
      : [];
    if (!engines.length) continue;
    const url = cleanTracking ? cleanResultUrl(source) : source.href;
    const host = source.hostname.replace(/^www\./u, "");
    // Avoid embedding long image URLs twice in every streamed result.
    const id = createHash("sha256")
      .update((item.hidden && resultKey(item)) ?? imageUrl ?? url)
      .digest("base64url")
      .slice(0, 20);
    results.push({
      id: `${tab}-${id}`,
      kind,
      url,
      openUrl: item.hidden ? createOpenPath(item as HiddenResult) : undefined,
      title: item.title,
      snippet: item.snippet,
      source: host,
      displayUrl: host,
      imageSource: imageUrl ? (item.source ?? host) : undefined,
      imageUrl,
      thumbnailUrl: normalizeWebUrl(item.thumbnailUrl) ?? imageUrl,
      resolution: item.resolution,
      author: item.author ?? (tab === "news" ? item.source : undefined),
      duration: item.duration,
      publishedAt: item.publishedAt,
      views: item.views,
      rating: item.rating,
      facts: item.facts,
      quote: item.quote,
      picture: item.picture,
      links: item.links?.map((page) => ({
        ...createLink(page, cleanTracking),
        title: page.title,
        snippet: page.snippet,
        facts: page.facts,
      })),
      engine: engines[0],
      engines,
    });
  }
  return rankResultsByEngineConsensus(results);
}
