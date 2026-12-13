import assert from "node:assert/strict";
import test from "node:test";

import { EngineHealth } from "../src/server/engines/health.ts";
import { mergeRankedLists } from "../src/server/engines/merge.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";
import { EngineParseError } from "../src/server/engines/types.ts";
import { normalizeUrlKey } from "../src/server/engines/url.ts";

test("normalizeUrlKey folds scheme, www, tracking params, AMP and trailing slashes", () => {
  const key = normalizeUrlKey("https://example.com/post?id=1");

  for (const variant of [
    "http://www.example.com/post/?id=1",
    "https://EXAMPLE.com/post?utm_source=x&id=1&fbclid=abc#section",
    "https://example.com/post/amp/?id=1",
    "https://amp.example.com/post?id=1&amp=1",
    "https://example-com.cdn.ampproject.org/c/s/example.com/post?id=1",
    "https://example.com:443/post?id=1",
  ]) {
    assert.equal(normalizeUrlKey(variant), key, variant);
  }

  assert.notEqual(
    normalizeUrlKey("https://example.com/post?id=2"),
    key,
    "real parameters still distinguish pages",
  );
  assert.equal(
    normalizeUrlKey("https://example.com/?b=2&a=1"),
    normalizeUrlKey("https://example.com/?a=1&b=2"),
  );
  assert.equal(normalizeUrlKey("javascript:alert(1)"), undefined);
  assert.equal(normalizeUrlKey("not a url"), undefined);
  assert.notEqual(
    normalizeUrlKey("http://example.com:443"),
    normalizeUrlKey("https://example.com"),
  );
  assert.notEqual(
    normalizeUrlKey("https://example.com:80"),
    normalizeUrlKey("http://example.com"),
  );
});

test("mergeRankedLists fuses ranks, deduplicates and records engines", () => {
  const merged = mergeRankedLists([
    {
      engine: "duckduckgo",
      weight: 1,
      results: [
        { url: "http://a.test/", title: "A ddg" },
        { url: "https://b.test/x", title: "B", snippet: "b snippet" },
        { url: "https://c.test/", title: "C" },
      ],
    },
    {
      engine: "brave",
      weight: 1,
      results: [
        { url: "https://www.b.test/x/", title: "B brave" },
        { url: "https://a.test", title: "A brave", snippet: "a snippet" },
        { url: "https://d.test/", title: "D" },
      ],
    },
  ]);

  assert.deepEqual(
    merged.map((result) => result.url),
    [
      "https://a.test",
      "https://b.test/x",
      "https://c.test/",
      "https://d.test/",
    ],
    "https preferred over http for the same page",
  );
  const [a, b] = merged;
  assert.deepEqual(a.engines, ["duckduckgo", "brave"]);
  assert.equal(a.title, "A ddg", "title from the engine ranking it highest");
  assert.equal(
    a.snippet,
    "a snippet",
    "missing snippet filled from other engine",
  );
  assert.deepEqual(b.engines, ["brave", "duckduckgo"]);
  assert.equal(b.title, "B brave");
  assert.equal(b.snippet, "b snippet");
  assert.ok(a.score > merged[2].score);
});

test("mergeRankedLists respects engine weights", () => {
  const merged = mergeRankedLists([
    {
      engine: "duckduckgo",
      weight: 0.5,
      results: [{ url: "https://x.test/", title: "X" }],
    },
    {
      engine: "brave",
      weight: 2,
      results: [{ url: "https://y.test/", title: "Y" }],
    },
  ]);

  assert.equal(merged[0].url, "https://y.test/");
});

test("EngineHealth bans on block, lets one probe through, and recovers", () => {
  let now = 1_000_000;
  const health = new EngineHealth(() => now);

  const first = health.admit("brave");
  assert.equal(first.allowed, true);
  assert.equal(first.probe, false);
  assert.equal(
    health.recordFailure(
      "brave",
      first.ticket,
      "blocked",
      "captcha",
      "captcha",
    ),
    true,
  );
  assert.equal(health.admit("brave").allowed, false);
  assert.equal(health.snapshot("brave").state, "banned");

  now += 12 * 60_000;
  const probe = health.admit("brave");
  assert.equal(probe.allowed, true);
  assert.equal(probe.probe, true);
  assert.deepEqual(
    health.admit("brave"),
    { allowed: false, reason: "probing" },
    "only one half-open probe at a time",
  );

  health.recordFailure("brave", probe.ticket, "blocked", "again", "captcha");
  const banned = health.snapshot("brave");
  assert.equal(banned.banLevel, 2);
  assert.ok(
    Date.parse(banned.bannedUntil) - now >= 20 * 60_000,
    "a failed probe doubles the ban",
  );

  now += 60 * 60_000;
  const recovery = health.admit("brave");
  assert.equal(recovery.allowed, true);
  health.recordSuccess("brave", 300, recovery.ticket);
  assert.equal(health.snapshot("brave").state, "ok");
  assert.equal(health.snapshot("brave").banLevel, 0);
});

test("EngineHealth ignores requests admitted before the current ban", () => {
  let now = 0;
  const health = new EngineHealth(() => now);
  const a = health.admit("duckduckgo");
  const b = health.admit("duckduckgo");
  const c = health.admit("duckduckgo");

  health.recordFailure("duckduckgo", a.ticket, "blocked", "captcha", "captcha");
  const bannedUntil = health.snapshot("duckduckgo").bannedUntil;

  health.recordSuccess("duckduckgo", 200, b.ticket);
  assert.equal(
    health.snapshot("duckduckgo").state,
    "banned",
    "an older success does not lift the ban",
  );
  assert.equal(
    health.recordFailure("duckduckgo", c.ticket, "timeout", "slow"),
    false,
  );
  assert.equal(
    health.recordFailure(
      "duckduckgo",
      c.ticket,
      "blocked",
      "captcha",
      "captcha",
    ),
    false,
    "a shared failure is not counted twice",
  );
  assert.equal(health.snapshot("duckduckgo").banLevel, 1);
  assert.equal(health.snapshot("duckduckgo").lastError, "captcha");
  assert.equal(health.snapshot("duckduckgo").bannedUntil, bannedUntil);
  now += 1;
  assert.equal(health.admit("duckduckgo").allowed, false);
});

test("a failed probe never shortens a tab ban", () => {
  let now = 1_000_000;
  const health = new EngineHealth(() => now);
  const first = health.admit("brave");
  health.recordFailure("brave", first.ticket, "blocked", "c", "captcha");
  now = Date.parse(health.snapshot("brave").bannedUntil) + 1;

  const probe = health.admit("brave");
  assert.equal(probe.probe, true);
  health.recordFailure("brave", probe.ticket, "timeout", "timed out");
  const banned = health.snapshot("brave");
  assert.equal(banned.banLevel, 2);
  assert.ok(
    Date.parse(banned.bannedUntil) - now >= 20 * 60_000,
    "the captcha base is kept",
  );
});

test("the late report of an expired tab probe cannot undo its replacement", () => {
  let now = 1_000_000;
  const health = new EngineHealth(() => now);
  const first = health.admit("brave");
  health.recordFailure("brave", first.ticket, "blocked", "c", "captcha");
  now = Date.parse(health.snapshot("brave").bannedUntil) + 1;
  const stale = health.admit("brave");
  now += 61_000;
  const replacement = health.admit("brave");
  assert.equal(replacement.allowed, true, "the lease expired");
  health.recordSuccess("brave", 100, replacement.ticket);

  health.recordFailure("brave", stale.ticket, "blocked", "c", "captcha");
  assert.equal(health.snapshot("brave").state, "ok");
});

test("engine backoff including jitter stays within six hours", () => {
  let now = 1_000;
  const health = new EngineHealth(() => now);
  const sixHours = 6 * 60 * 60_000;
  for (let i = 0; i < 9; i++) {
    const admission = health.admit("brave");
    assert.equal(admission.allowed, true);
    health.recordFailure(
      "brave",
      admission.ticket,
      "blocked",
      "captcha",
      "captcha",
    );
    const expires = Date.parse(health.snapshot("brave").bannedUntil);
    assert.ok(expires - now <= sixHours);
    now = expires;
  }
});

test("EngineHealth bans after repeated errors and paces with a token bucket", () => {
  let now = 0;
  const health = new EngineHealth(() => now);

  for (let index = 0; index < 3; index += 1) {
    const admission = health.admit("duckduckgo");
    assert.equal(admission.allowed, true);
    health.recordFailure("duckduckgo", admission.ticket, "error", "boom");
  }
  assert.equal(health.admit("duckduckgo").allowed, false);

  const fresh = new EngineHealth(() => now);
  let admitted = 0;
  while (fresh.admit("startpage").allowed) {
    admitted += 1;
  }
  assert.equal(admitted, 6);
  now += 2_000;
  assert.equal(fresh.admit("startpage").allowed, true);
});

function fakeEngine(id, behaviour) {
  return {
    id,
    displayName: id,
    weight: 1,
    createSession: () => ({ calls: 0 }),
    buildRequest: (query) => ({
      method: "GET",
      url: `https://${id}.test/?q=${encodeURIComponent(query.query)}&p=${query.page}`,
    }),
    detectBlock: (response) =>
      response.status === 429 ? { kind: "rate-limited", detail: "429" } : null,
    parse: (body) => {
      if (body === "junk") {
        throw new EngineParseError(id, "no result blocks");
      }
      return JSON.parse(body);
    },
    updateSession: (_response, _query, ctx) => {
      ctx.session.calls += 1;
    },
    behaviour,
  };
}

function createMetaSearch(engines, now) {
  const calls = [];
  const byId = new Map(engines.map((engine) => [engine.id, engine]));
  const metasearch = new MetaSearch({
    engines,
    selectors: () => ({}),
    resetClient: () => undefined,
    now,
    fetch: async (id, request) => {
      calls.push(`${id} ${request.url}`);
      return byId.get(id).behaviour(request);
    },
  });

  return { calls, metasearch };
}

const page = (results, extra = {}) => ({
  status: 200,
  url: "https://x.test/",
  headers: new Headers(),
  body: JSON.stringify({ results, suggestions: [], hasMore: true, ...extra }),
});

const query = { query: "rust", page: 1, safeSearch: 1 };

test("a selector failure is isolated and never leaves a probe stuck", async () => {
  let now = 0;
  const metasearch = new MetaSearch({
    engines: [fakeEngine("brave"), fakeEngine("mojeek")],
    now: () => now,
    selectors(id) {
      if (id === "brave") throw new Error("invalid config");
      return {};
    },
    fetch: async () => page([{ url: "https://ok.test", title: "OK" }]),
  });
  const { health } = metasearch;
  health.recordFailure(
    "brave",
    health.admit("brave").ticket,
    "blocked",
    "blocked",
  );
  now += 120_000;
  const result = await metasearch.search(query);
  assert.equal(result.results.length, 1);
  assert.equal(result.allFailed, false);
  assert.equal(
    result.engines.find((run) => run.engine === "brave").status,
    "error",
  );
  assert.equal(health.snapshot("brave").state, "banned");
});

test("the last supported page never advertises another page", async () => {
  const engine = fakeEngine("brave", () =>
    page([{ url: "https://ok.test/", title: "OK" }]),
  );
  engine.maxPage = 1;
  const { metasearch } = createMetaSearch([engine]);
  assert.equal((await metasearch.search(query)).hasMore, false);
});

test("a transport ignoring cancellation cannot stall the other engines", async () => {
  const metasearch = new MetaSearch({
    engines: [fakeEngine("brave"), fakeEngine("mojeek")],
    selectors: () => ({}),
    engineTimeoutMs: 30,
    fetch: async (id) =>
      id === "brave"
        ? new Promise(() => {})
        : page([{ url: "https://ok.test/", title: "OK" }]),
  });
  const result = await metasearch.search(query);
  assert.equal(result.results.length, 1);
  assert.equal(
    result.engines.find((run) => run.engine === "brave").status,
    "timeout",
  );
});

test("MetaSearch merges engines and reports failures per engine", async () => {
  const { metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://a.test/", title: "A" }], {
        suggestions: ["rust lang"],
      }),
    ),
    fakeEngine("brave", () => ({
      status: 429,
      url: "",
      headers: new Headers(),
      body: "",
    })),
    fakeEngine("startpage", () => ({
      status: 200,
      url: "",
      headers: new Headers(),
      body: "junk",
    })),
  ]);

  const result = await metasearch.search(query);
  assert.equal(result.allFailed, false);
  assert.equal(result.cache, "miss");
  assert.deepEqual(
    result.results.map((item) => item.url),
    ["https://a.test/"],
  );
  assert.deepEqual(result.suggestions, ["rust lang"]);
  assert.deepEqual(
    Object.fromEntries(result.engines.map((run) => [run.engine, run.status])),
    { duckduckgo: "ok", brave: "blocked", startpage: "parse-error" },
  );
  assert.equal(metasearch.health.snapshot("brave").state, "banned");
});

test("MetaSearch caches and singleflights identical queries", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", async () => {
      await gate;
      return page([{ url: "https://a.test/", title: "A" }]);
    }),
  ]);

  const first = metasearch.search(query);
  const second = metasearch.search({ ...query, query: "  rust " });
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(
    calls.length,
    1,
    "identical in-flight queries share one request",
  );
  assert.deepEqual(a.results, b.results);

  const cached = await metasearch.search(query);
  assert.equal(cached.cache, "fresh");
  assert.equal(calls.length, 1);
});

test("MetaSearch serves stale results and revalidates in the background", async () => {
  let now = 0;
  let version = 0;
  const { calls, metasearch } = createMetaSearch(
    [
      fakeEngine("duckduckgo", () => {
        version += 1;
        return page([{ url: `https://v${version}.test/`, title: "V" }]);
      }),
    ],
    () => now,
  );

  await metasearch.search(query);
  now += 10 * 60_000;
  const stale = await metasearch.search(query);
  assert.equal(stale.cache, "stale");
  assert.equal(stale.results[0].url, "https://v1.test/");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2, "revalidated in the background");
  const fresh = await metasearch.search(query);
  assert.equal(fresh.cache, "fresh");
  assert.equal(fresh.results[0].url, "https://v2.test/");

  now += 60 * 60_000;
  const expired = await metasearch.search(query);
  assert.equal(expired.cache, "miss");
});

test("MetaSearch reports allFailed and does not cache total failures", async () => {
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () => {
      throw new Error("connect ECONNREFUSED");
    }),
  ]);

  const result = await metasearch.search(query);
  assert.equal(result.allFailed, true);
  assert.equal(result.engines[0].status, "error");
  await metasearch.search(query);
  assert.equal(calls.length, 2);
});

test("MetaSearch rejects when the caller aborts", async () => {
  const { metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () => new Promise(() => undefined)),
  ]);
  const controller = new AbortController();
  const pending = metasearch.search(query, { signal: controller.signal });
  controller.abort(new Error("client went away"));
  await assert.rejects(pending, /client went away/);
});

test("mergeCookieHeader keeps jar cookies and lets request cookies win", async () => {
  const { mergeCookieHeader } = await import("../src/server/engines/http.ts");

  assert.equal(
    mergeCookieHeader("session=1; preferences=old", "preferences=new; extra=2"),
    "session=1; preferences=new; extra=2",
  );
  assert.equal(mergeCookieHeader("", "a=1"), "a=1");
});

test("MetaSearch retries once after an engine clears a challenge", async () => {
  let challenged = true;
  const engine = fakeEngine("startpage", () =>
    challenged
      ? { status: 200, url: "", headers: new Headers(), body: "challenge" }
      : page([{ url: "https://ok.test/", title: "OK" }]),
  );
  engine.detectBlock = (response) =>
    response.body === "challenge" ? { kind: "captcha", detail: "pow" } : null;
  engine.clearChallenge = async () => {
    challenged = false;
    return true;
  };
  const { calls, metasearch } = createMetaSearch([engine]);

  const result = await metasearch.search(query);
  assert.equal(result.engines[0].status, "ok");
  assert.equal(calls.length, 2);
});

test("MetaSearch lets an engine resolve pages with follow-up requests", async () => {
  const engine = fakeEngine("brave", (request) =>
    request.url.includes("/go/")
      ? page([{ url: "https://resolved.test/", title: "R" }])
      : page([]),
  );
  engine.resolve = async (_html, _query, _ctx, fetchPage) => {
    const followUp = await fetchPage({
      method: "GET",
      url: "https://brave.test/go/1",
    });
    return JSON.parse(followUp.body);
  };
  const { calls, metasearch } = createMetaSearch([engine]);

  const result = await metasearch.search(query);
  assert.deepEqual(
    result.results.map((item) => item.url),
    ["https://resolved.test/"],
  );
  assert.equal(calls.length, 2);
});

test("MetaSearch does no work for an already aborted caller", async () => {
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://a.test/", title: "A" }]),
    ),
  ]);
  const controller = new AbortController();
  controller.abort(new Error("gone"));

  await assert.rejects(
    metasearch.search(query, { signal: controller.signal }),
    /gone/,
  );
  assert.equal(calls.length, 0);

  await metasearch.search(query);
  await assert.rejects(
    metasearch.search(query, { signal: controller.signal }),
    /gone/,
    "cache hits also honour the abort",
  );
});

test("MetaSearch keeps internal whitespace in the cache key", async () => {
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://a.test/", title: "A" }]),
    ),
  ]);

  await metasearch.search({ ...query, query: '"a  b"' });
  await metasearch.search({ ...query, query: '"a b"' });
  await metasearch.search({ ...query, query: ' "a b" ' });
  assert.equal(calls.length, 2);
});

test("MetaSearch counts real upstream requests and skips engines past maxPage", async () => {
  const brave = fakeEngine("brave", (request) =>
    request.url.includes("/go/")
      ? page([{ url: "https://resolved.test/", title: "R" }])
      : page([]),
  );
  brave.maxPage = 2;
  brave.resolve = async (_html, _query, _ctx, fetchPage) => {
    await fetchPage({ method: "GET", url: "https://brave.test/go/1" });
    const second = await fetchPage({
      method: "GET",
      url: "https://brave.test/go/2",
    });
    return JSON.parse(second.body);
  };
  const { calls, metasearch } = createMetaSearch([
    brave,
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://a.test/", title: "A" }]),
    ),
  ]);

  const first = await metasearch.search(query);
  assert.equal(first.requestCount, 4);
  const joined = await Promise.all([
    metasearch.search({ ...query, page: 2 }),
    metasearch.search({ ...query, page: 2 }),
  ]);
  assert.deepEqual(
    joined.map((result) => result.requestCount),
    [4, 0],
    "a caller joining an in-flight search caused no requests",
  );
  assert.equal((await metasearch.search(query)).requestCount, 0, "cache hit");

  calls.length = 0;
  const third = await metasearch.search({ ...query, page: 3 });
  assert.deepEqual(
    third.engines.map((run) => run.engine),
    ["duckduckgo"],
  );
  assert.equal(calls.length, 1);
});

test("MetaSearch bounds each caller by its own deadline during shared challenge work", async () => {
  let releaseSolve;
  const solving = new Promise((resolve) => {
    releaseSolve = resolve;
  });
  const engine = fakeEngine("startpage", () =>
    page([{ url: "https://ok.test/", title: "OK" }]),
  );
  engine.prepare = () => solving;
  const metasearch = new MetaSearch({
    engines: [engine],
    selectors: () => ({}),
    resetClient: () => undefined,
    engineTimeoutMs: 50,
    fetch: async (_id, request) => engine.behaviour(request),
  });

  const started = performance.now();
  const result = await metasearch.search(query);
  assert.equal(result.engines[0].status, "timeout");
  assert.ok(
    performance.now() - started < 1_000,
    "did not wait for the shared solve",
  );
  releaseSolve();
});

test("previews reach early and late subscribers without delaying or replacing the final merge", async () => {
  const slow = Promise.withResolvers();
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("brave", () => slow.promise),
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://fast.test", title: "First" }]),
    ),
  ]);
  const first = Promise.withResolvers();
  const pending = metasearch.search(query, { onFirstResults: first.resolve });
  const early = await first.promise;
  assert.deepEqual(
    early.map((r) => r.title),
    ["First"],
  );
  const late = Promise.withResolvers();
  const joined = metasearch.search(query, { onFirstResults: late.resolve });
  assert.deepEqual(await late.promise, early);
  slow.resolve(page([{ url: "https://slow.test", title: "Second" }]));
  const [a, b] = await Promise.all([pending, joined]);
  assert.equal(calls.length, 2);
  assert.equal(a.results.length, 2);
  assert.deepEqual(a.results, b.results);
  assert.equal(b.requestCount, 0);
  let previews = 0;
  const cached = await metasearch.search(query, {
    onFirstResults: () => previews++,
  });
  assert.equal(cached.cache, "fresh");
  assert.equal(cached.results.length, 2);
  assert.equal(previews, 0);
});

test("empty, failed and canceled requests never publish a preview", async () => {
  const gate = Promise.withResolvers();
  const { metasearch } = createMetaSearch([
    fakeEngine("mojeek", () => page([])),
    fakeEngine("duckduckgo", () => {
      throw new Error("offline");
    }),
    fakeEngine("brave", () => gate.promise),
    fakeEngine("startpage", () => gate.promise),
  ]);
  const controller = new AbortController();
  const previews = [];
  const all = metasearch.search(query, {
    onFirstResults: (items) => previews.push(items),
  });
  const canceled = metasearch.search(query, {
    signal: controller.signal,
    onFirstResults: (items) => previews.push(items),
  });
  controller.abort();
  await assert.rejects(canceled, { name: "AbortError" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(previews.length, 0);
  gate.resolve(page([{ url: "https://result.test", title: "OK" }]));
  const result = await all;
  assert.equal(previews.length, 1);
  assert.equal(result.results[0].engines.length, 2);
});

test("overlapping selections share each live provider and reuse only matching fresh pages", async () => {
  const gate = Promise.withResolvers();
  let now = 0;
  const { calls, metasearch } = createMetaSearch(
    ["brave", "duckduckgo", "bing"].map((id) =>
      fakeEngine(id, async () => {
        await gate.promise;
        return page([{ url: `https://${id}.test/`, title: id }]);
      }),
    ),
    () => now,
  );
  const a = metasearch.search(query, { engines: ["brave", "bing"] });
  const b = metasearch.search(query, { engines: ["bing", "duckduckgo"] });
  gate.resolve();
  const [left, right] = await Promise.all([a, b]);
  assert.equal(calls.length, 3);
  assert.equal(left.requestCount + right.requestCount, 3);
  assert.deepEqual(left.results.map((r) => r.title).sort(), ["bing", "brave"]);
  assert.deepEqual(right.results.map((r) => r.title).sort(), [
    "bing",
    "duckduckgo",
  ]);
  const subset = await metasearch.search(query, { engines: ["bing"] });
  assert.equal(subset.requestCount, 0);
  assert.deepEqual(
    subset.results.map((r) => r.title),
    ["bing"],
  );
  const other = await metasearch.search(
    { ...query, safeSearch: 2 },
    { engines: ["bing"] },
  );
  assert.equal(other.requestCount, 1);
  assert.equal(
    (await metasearch.search(query, { engines: ["brave"], bypassCache: true }))
      .requestCount,
    1,
  );
  now = 61000;
  const expired = await metasearch.search(query, {
    engines: ["bing", "brave", "duckduckgo"],
  });
  assert.equal(expired.requestCount, 3);
});

test("a burst shares the remaining capacity without lifting provider limits", async () => {
  let now = 1;
  const ids = ["duckduckgo", "brave", "mojeek", "startpage", "bing"];
  const { metasearch, calls } = createMetaSearch(
    ids.map((id) =>
      fakeEngine(id, () =>
        page([{ title: id, url: `https://${id}.example/` }]),
      ),
    ),
    () => now,
  );
  const ask = (n) => metasearch.search({ ...query, query: `distinct ${n}` });
  const burst = await Promise.all(Array.from({ length: 10 }, (_, i) => ask(i)));
  assert.ok(burst.slice(0, 4).every((p) => p.results.length === 5));
  assert.ok(burst.slice(4, 9).every((p) => p.results.length >= 2));
  assert.equal(burst[9].allFailed, true);
  assert.ok(burst[9].engines.every((run) => run.status === "busy"));
  assert.equal(calls.length, 30);
  for (const id of ids)
    assert.equal(calls.filter((call) => call.startsWith(id)).length, 6);
  assert.equal((await ask(1)).cache, "fresh");
  now += 2000;
  assert.equal((await ask(9)).allFailed, false);
});
test("provider page positions survive merging and distinguish cache entries", async () => {
  const { metasearch, calls } = createMetaSearch([
    fakeEngine("bing", () =>
      page([{ title: "example", url: "https://example.test/" }], {
        nextOffset: 30,
      }),
    ),
  ]);
  assert.deepEqual((await metasearch.search(query)).nextOffsets, { bing: 30 });
  for (const bing of [30, 31, 30])
    await metasearch.search({ ...query, page: 2, offsets: { bing } });
  assert.equal(calls.length, 3);
});
