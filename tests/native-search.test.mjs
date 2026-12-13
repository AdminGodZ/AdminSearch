import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const root = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only")
      return { shortCircuit: true, url: "data:text/javascript,export{}" };
    if (specifier === "@/server/engines")
      return next(new URL("server/engines/index.ts", root).href, context);
    if (specifier.startsWith("@/"))
      return next(new URL(`${specifier.slice(2)}.ts`, root).href, context);
    if (
      specifier.startsWith("./") &&
      !specifier.endsWith(".ts") &&
      !specifier.endsWith(".json") &&
      context.parentURL?.startsWith(root.href)
    )
      return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

delete process.env.RATE_LIMIT_REDIS_URL;
delete process.env.SEARCH_CONTINUATION_REDIS_URL;
const {
  fetchNativeResults,
  SearchBusyError,
  ExpiredContinuationError,
  SearchUpstreamError,
} = await import("../src/features/search/server/native-search.ts");
const { createSearchTiming } = await import(
  "../src/features/search/server/search-timing.ts"
);
const { loadSearchContinuation } = await import(
  "../src/features/search/server/search-continuation-store.ts?second-route"
);
const registry = {};
globalThis[Symbol.for("adminsearch.registries")] = { images: registry };
const ids = ["duckduckgo", "brave", "startpage", "mojeek", "bing"];
const options = { enabledEngines: ids, resultsPerPage: 20 };
const request = { q: "large photo gallery", tab: "images", page: 1 };
const batch = (n, start = 0) => ({
  results: Array.from({ length: n }, (_, i) => ({
    url: `https://site.test/${start + i}`,
    title: `image ${start + i}`,
    engines: [ids[i % ids.length]],
    imageUrl: `https://image.test/${start + i}/${"x".repeat(450)}`,
    thumbnailUrl: `https://preview.test/${start + i}/${"y".repeat(450)}`,
    snippet: "The view from the mountain. ".repeat(10),
    score: 1,
    bestRank: 1,
  })),
  suggestions: [],
  engines: ids.map((engine) => ({ engine, status: "ok" })),
  hasMore: true,
  nextEngines: ["bing"],
  nextOffsets: { bing: 30 },
  allFailed: false,
});

test("large multi-provider media continuations survive independent route imports and fit pages", async () => {
  const large = batch(255);
  assert.ok(Buffer.byteLength(JSON.stringify(large.results)) > 256 * 1024);
  let calls = 0;
  registry.search = async () => {
    calls++;
    return large;
  };
  const initial = await fetchNativeResults(request, options);
  assert.equal(initial.results.length, 20);
  assert.equal(initial.totalResults, 255);
  assert.ok(initial.nextPageCursor);
  const saved = await loadSearchContinuation(initial.nextPageCursor);
  assert.deepEqual(saved.pagination.nextOffsets, { bing: 30 });
  assert.equal(saved.pagination.bufferedResults.length, 235);
  assert.equal(saved.pagination.bufferedResults[0].score, undefined);
  const seen = new Set(initial.results.map((r) => r.imageUrl));
  let cursor = initial.nextPageCursor;
  for (let page = 2; page <= 12; page++) {
    const next = await fetchNativeResults(
      { ...request, page, cursor },
      options,
    );
    assert.equal(next.results.length, 20);
    cursor = next.nextPageCursor;
    for (const result of next.results) seen.add(result.imageUrl);
  }
  assert.equal(seen.size, 240);
  assert.equal(cursor, undefined);
  assert.equal(calls, 1);
});

test("missing, expired and mismatched cursors never replay previous provider requests", async () => {
  let calls = 0;
  registry.search = async () => {
    calls++;
    return batch(29);
  };
  const { nextPageCursor: cursor } = await fetchNativeResults(request, options);
  for (const change of [
    { page: 12, cursor: "search_v2_aaaaaaaaaaaaaaaaaaaaaaaa" },
    { page: 12 },
    { page: 2, cursor, q: "different" },
    { page: 3, cursor },
    { page: 2, cursor, safeSearch: 2 },
  ]) {
    await assert.rejects(
      fetchNativeResults({ ...request, ...change }, options),
      ExpiredContinuationError,
    );
  }
  assert.equal(calls, 1);
});

test("partial buffers survive outage and a failed load-more can be retried after recovery", async () => {
  let calls = 0;
  registry.search = async (q, { engines }) => {
    calls++;
    if (calls === 1) return batch(29);
    assert.deepEqual(engines, ["bing"]);
    assert.equal(q.page, 2);
    assert.deepEqual(q.offsets, { bing: 30 });
    if (calls === 4)
      return {
        ...batch(20, 29),
        hasMore: false,
        nextEngines: [],
        nextOffsets: undefined,
      };
    return {
      ...batch(0),
      allFailed: true,
      hasMore: false,
      engines: [{ engine: "bing", status: "timeout" }],
    };
  };
  const first = await fetchNativeResults(request, options);
  const partial = await fetchNativeResults(
    { ...request, page: 2, cursor: first.nextPageCursor },
    options,
  );
  assert.equal(partial.results.length, 9);
  assert.deepEqual(partial.providerFailures, [
    { engine: "bing", reason: "timeout" },
  ]);
  const third = { ...request, page: 3, cursor: partial.nextPageCursor };
  await assert.rejects(fetchNativeResults(third, options), SearchUpstreamError);
  assert.equal((await fetchNativeResults(third, options)).results.length, 20);
  assert.equal(calls, 4);
});

test("distinguish local overload from provider refusal and omit internal details in timing", async () => {
  const outcome = {
    ...batch(0),
    cache: "miss",
    requestCount: 0,
    allFailed: true,
    hasMore: false,
    engines: [{ engine: "bing", status: "busy", reason: "private error" }],
  };
  registry.search = async () => outcome;
  const timing = createSearchTiming();
  await assert.rejects(
    fetchNativeResults(request, {
      ...options,
      onEnginePage: timing.recordEnginePage,
    }),
    SearchBusyError,
  );
  const header = timing.toServerTiming();
  assert.match(header, /engine-bing;dur=0;desc="busy 0"/);
  assert.doesNotMatch(header, /private error|gallery/);
  registry.search = async () => ({
    ...outcome,
    engines: [{ engine: "bing", status: "blocked" }],
  });
  const unavailable = await fetchNativeResults(request, options);
  assert.deepEqual(unavailable.providerFailures, [
    { engine: "bing", reason: "blocked" },
  ]);
  assert.equal(unavailable.hasMore, false);
});
