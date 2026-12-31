import assert from "node:assert/strict";
import test from "node:test";

import {
  AUTOCOMPLETE_USER_AGENT,
  createAutocompleteService,
  parseRetryAfter,
} from "../src/features/search/server/autocomplete-service.ts";

function openSearch(query, suggestions, init = {}) {
  return Response.json([query, suggestions], init);
}

function createRecordingFetcher(respond) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, init });
    return respond(url, init, calls.length);
  };
  return { calls, fetcher };
}

test("only the selected provider is contacted, with a plain honest request", async () => {
  const { calls, fetcher } = createRecordingFetcher((url) =>
    openSearch(url.searchParams.get("query"), ["rust lang", "rust book"]),
  );
  const service = createAutocompleteService({ fetcher });

  assert.deepEqual(
    await service.getSuggestions({ provider: "bing", query: " rust " }),
    ["rust lang", "rust book"],
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.hostname, "www.bing.com");
  assert.equal(calls[0].url.searchParams.get("query"), "rust");

  const { init } = calls[0];
  assert.equal(init.headers["user-agent"], AUTOCOMPLETE_USER_AGENT);
  assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"]);
  assert.ok(init.signal instanceof AbortSignal);
});

test("Brave, which refuses other clients, is asked like by a browser", async () => {
  const plain = createRecordingFetcher(() => openSearch("q", ["plain"]));
  const browser = createRecordingFetcher(() =>
    openSearch("rust", ["rust lang"]),
  );
  const service = createAutocompleteService({
    fetcher: plain.fetcher,
    browserFetcher: browser.fetcher,
  });

  assert.deepEqual(
    await service.getSuggestions({ provider: "brave", query: "rust" }),
    ["rust lang"],
  );
  assert.equal(plain.calls.length, 0);
  assert.equal(browser.calls.length, 1);
  assert.equal(browser.calls[0].url.hostname, "search.brave.com");
  // Nothing but the query leaves the server: no cookies, no own user agent.
  assert.deepEqual(Object.keys(browser.calls[0].init).sort(), [
    "accept",
    "signal",
  ]);
});

test("a refusal of the browser connection still starts the cooldown", async () => {
  const browser = createRecordingFetcher(
    () => new Response("", { status: 429 }),
  );
  const service = createAutocompleteService({
    browserFetcher: browser.fetcher,
  });

  for (const query of ["one", "two"])
    assert.deepEqual(
      await service.getSuggestions({ provider: "brave", query }),
      [],
    );
  assert.equal(browser.calls.length, 1);
  assert.ok(service.getCooldownMs("brave") > 0);
});

test("the cache is per provider and never answers for another provider", async () => {
  const { calls, fetcher } = createRecordingFetcher((url) =>
    openSearch("q", [`from ${url.hostname}`]),
  );
  const service = createAutocompleteService({ fetcher });

  assert.deepEqual(
    await service.getSuggestions({ provider: "bing", query: "privacy" }),
    ["from www.bing.com"],
  );
  assert.deepEqual(
    await service.getSuggestions({ provider: "bing", query: "PRIVACY" }),
    ["from www.bing.com"],
  );
  assert.deepEqual(
    await service.getSuggestions({ provider: "startpage", query: "privacy" }),
    ["from www.startpage.com"],
  );
  assert.deepEqual(
    calls.map(({ url }) => url.hostname),
    ["www.bing.com", "www.startpage.com"],
  );
});

test("cache entries expire and each provider cache is bounded", async () => {
  let currentTime = 0;
  const { calls, fetcher } = createRecordingFetcher((url) =>
    openSearch("q", [`${url.searchParams.get("q")} result`]),
  );
  const service = createAutocompleteService({
    cacheMaxEntriesPerProvider: 2,
    cacheTtlMs: 100,
    fetcher,
    now: () => currentTime,
  });
  const get = (query) => service.getSuggestions({ provider: "kagi", query });

  await get("alpha");
  currentTime = 99;
  await get("alpha");
  assert.equal(calls.length, 1);
  currentTime = 100;
  await get("alpha");
  assert.equal(calls.length, 2);

  await get("bravo");
  await get("alpha");
  await get("charlie");
  assert.equal(calls.length, 4);
  await get("alpha");
  assert.equal(calls.length, 4, "recently used entry survives");
  await get("bravo");
  assert.equal(calls.length, 5, "least recently used entry was evicted");
});

test("concurrent identical queries share one upstream request", async () => {
  let finish;
  const { calls, fetcher } = createRecordingFetcher(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const service = createAutocompleteService({ fetcher });
  const first = service.getSuggestions({ provider: "google", query: "Rust" });
  const second = service.getSuggestions({
    provider: "google",
    query: " rust ",
  });

  assert.equal(calls.length, 1);
  finish(openSearch("rust", ["rust lang"]));
  assert.deepEqual(await first, ["rust lang"]);
  assert.deepEqual(await second, ["rust lang"]);
});

test("an older answer comes at once and is renewed for the next caller", async () => {
  let currentTime = 0;
  const { calls, fetcher } = createRecordingFetcher((_url, _init, count) =>
    count === 3
      ? new Response(null, { status: 429 })
      : openSearch("q", [`answer ${count}`]),
  );
  const service = createAutocompleteService({
    cacheTtlMs: 1_000,
    fetcher,
    freshMs: 100,
    now: () => currentTime,
  });
  const get = () => service.getSuggestions({ provider: "kagi", query: "rust" });
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(await get(), ["answer 1"]);
  currentTime = 100;
  assert.deepEqual(await get(), ["answer 1"]);
  await settle();
  assert.equal(calls.length, 2);
  assert.deepEqual(await get(), ["answer 2"]);
  assert.equal(calls.length, 2);

  // It also bridges the time in which the provider refuses to answer.
  currentTime = 200;
  assert.deepEqual(await get(), ["answer 2"]);
  await settle();
  assert.ok(service.getCooldownMs("kagi") > 0);
  assert.deepEqual(await get(), ["answer 2"]);
  assert.equal(calls.length, 3);
  currentTime = 1_100;
  assert.deepEqual(await get(), []);
});

test("an empty answer is short-lived and never replaces suggestions", async () => {
  let currentTime = 0;
  let suggestions = [];
  const { calls, fetcher } = createRecordingFetcher(() =>
    openSearch("q", suggestions),
  );
  const service = createAutocompleteService({
    emptyFreshMs: 10,
    fetcher,
    freshMs: 100,
    now: () => currentTime,
  });
  const get = () => service.getSuggestions({ provider: "kagi", query: "rust" });

  assert.deepEqual(await get(), []);
  assert.deepEqual(await get(), []);
  assert.equal(calls.length, 1);
  currentTime = 10;
  suggestions = ["rust lang"];
  assert.deepEqual(await get(), ["rust lang"], "waits for the new answer");

  currentTime = 110;
  suggestions = [];
  assert.deepEqual(await get(), ["rust lang"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 3);
  assert.deepEqual(await get(), ["rust lang"]);
});

test("connecting ahead sends no text and only happens after a pause", async () => {
  let currentTime = 0;
  const { calls, fetcher } = createRecordingFetcher((_url, init) =>
    init.method === "HEAD"
      ? new Response(null, { status: 404 })
      : openSearch("q", ["rust lang"]),
  );
  const service = createAutocompleteService({
    browserFetcher: fetcher,
    fetcher,
    now: () => currentTime,
  });

  await service.warmUp("google");
  await service.warmUp("google");
  await service.warmUp("brave");
  assert.deepEqual(
    calls.map(({ url, init }) => [url.href, init.method]),
    [["https://suggestqueries.google.com/", "HEAD"]],
  );

  currentTime = 200_000;
  await service.getSuggestions({ provider: "google", query: "rust" });
  currentTime = 300_000;
  await service.warmUp("google");
  assert.equal(calls.length, 2, "a request keeps the connection open too");
  currentTime = 400_000;
  await service.warmUp("google");
  assert.equal(calls.length, 3);

  const offline = createAutocompleteService({
    fetcher: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await offline.warmUp("bing");
});

test("only Google learns the visitor's country, and nobody gets another's", async () => {
  const { calls, fetcher } = createRecordingFetcher((url) =>
    openSearch("migros", [`in ${url.searchParams.get("gl")}`]),
  );
  const service = createAutocompleteService({ fetcher });
  const get = (provider, country) =>
    service.getSuggestions({
      provider,
      query: "migros",
      visitor: { country, language: "de-CH" },
    });

  assert.deepEqual(await get("google", "ch"), ["in ch"]);
  assert.deepEqual(await get("google", "nl"), ["in nl"]);
  assert.deepEqual(await get("google", "ch"), ["in ch"]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.searchParams.get("hl"), "de-CH");

  await get("bing", "ch");
  await get("bing", "nl");
  assert.equal(calls.length, 3);
  assert.equal(calls[2].url.search, "?query=migros");
});

test("invalid query lengths never reach a provider", async () => {
  const { calls, fetcher } = createRecordingFetcher(() =>
    openSearch("q", ["x"]),
  );
  const service = createAutocompleteService({ fetcher });

  assert.deepEqual(
    await service.getSuggestions({ provider: "bing", query: "  " }),
    [],
  );
  assert.deepEqual(
    await service.getSuggestions({ provider: "bing", query: "x".repeat(129) }),
    [],
  );
  assert.equal(calls.length, 0);
});

test("slow providers time out to no suggestions, which are not cached", async () => {
  let hang = true;
  const { calls, fetcher } = createRecordingFetcher((_url, init) =>
    hang
      ? new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () =>
            reject(init.signal.reason),
          );
        })
      : openSearch("q", ["late"]),
  );
  const service = createAutocompleteService({ fetcher, timeoutMs: 20 });

  assert.deepEqual(
    await service.getSuggestions({ provider: "wikipedia", query: "slow" }),
    [],
  );
  hang = false;
  assert.deepEqual(
    await service.getSuggestions({ provider: "wikipedia", query: "slow" }),
    ["late"],
  );
  assert.equal(calls.length, 2);
});

test("unexpected responses yield no suggestions and are not cached", async () => {
  const bodies = [
    () =>
      new Response("<html>challenge</html>", {
        headers: { "content-type": "text/html" },
      }),
    () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://elsewhere.example/" },
      }),
    () =>
      new Response("{not json", {
        headers: { "content-type": "application/json" },
      }),
    () =>
      new Response(JSON.stringify(["q", ["x".repeat(100)]]), {
        headers: {
          "content-type": "application/json",
          "content-length": "999999",
        },
      }),
    () =>
      new Response(`["q",["${"y".repeat(70_000)}"]]`, {
        headers: { "content-type": "application/json" },
      }),
    () =>
      new Response("[]", {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
  ];
  let index = 0;
  const { calls, fetcher } = createRecordingFetcher(() => bodies[index]());
  const service = createAutocompleteService({ fetcher });

  for (index = 0; index < bodies.length; index += 1) {
    assert.deepEqual(
      await service.getSuggestions({ provider: "bing", query: "broken" }),
      [],
      `response ${index}`,
    );
  }
  assert.equal(calls.length, bodies.length);
});

test("anti-hijacking prefixes and declared charsets are handled", async () => {
  const latin1 = Buffer.from('["mün",["münchen"]]', "latin1");
  const responses = [
    new Response(`)]}'\n["q",["prefixed"]]`, {
      headers: { "content-type": "text/javascript; charset=UTF-8" },
    }),
    new Response(latin1, {
      headers: { "content-type": "text/javascript; charset=ISO-8859-1" },
    }),
  ];
  const { fetcher } = createRecordingFetcher(
    (_url, _init, count) => responses[count - 1],
  );
  const service = createAutocompleteService({ fetcher });

  assert.deepEqual(
    await service.getSuggestions({ provider: "google", query: "pre" }),
    ["prefixed"],
  );
  assert.deepEqual(
    await service.getSuggestions({ provider: "google", query: "mün" }),
    ["münchen"],
  );
});

test("upstream refusals pause that provider only, honouring Retry-After within bounds", async () => {
  let currentTime = 1_000;
  let refuse = true;
  const { calls, fetcher } = createRecordingFetcher((url) =>
    refuse && url.hostname === "duckduckgo.com"
      ? new Response("slow down", {
          status: 429,
          headers: { "retry-after": "120" },
        })
      : openSearch("q", [`ok ${url.hostname}`]),
  );
  const service = createAutocompleteService({
    cooldownMs: 30_000,
    fetcher,
    maxCooldownMs: 300_000,
    now: () => currentTime,
  });

  assert.deepEqual(
    await service.getSuggestions({ provider: "duckduckgo", query: "one" }),
    [],
  );
  assert.equal(service.getCooldownMs("duckduckgo"), 120_000);
  assert.deepEqual(
    await service.getSuggestions({ provider: "duckduckgo", query: "two" }),
    [],
  );
  assert.equal(calls.length, 1, "no request while cooling down");
  assert.deepEqual(
    await service.getSuggestions({ provider: "bing", query: "two" }),
    ["ok www.bing.com"],
    "other providers are unaffected",
  );

  currentTime += 120_000;
  refuse = false;
  assert.deepEqual(
    await service.getSuggestions({ provider: "duckduckgo", query: "two" }),
    ["ok duckduckgo.com"],
  );
});

test("cooldowns use the minimum without Retry-After and clamp long ones", async () => {
  let status = 403;
  let retryAfter;
  const { fetcher } = createRecordingFetcher(
    () =>
      new Response("", {
        status,
        headers: retryAfter ? { "retry-after": retryAfter } : {},
      }),
  );
  const service = createAutocompleteService({
    cooldownMs: 10_000,
    fetcher,
    maxCooldownMs: 60_000,
    now: () => 0,
  });

  await service.getSuggestions({ provider: "startpage", query: "blocked" });
  assert.equal(service.getCooldownMs("startpage"), 10_000);

  status = 503;
  retryAfter = "86400";
  await service.getSuggestions({ provider: "qwant", query: "blocked" });
  assert.equal(service.getCooldownMs("qwant"), 60_000);
});

test("Retry-After accepts seconds and HTTP dates", () => {
  assert.equal(parseRetryAfter("30", 0), 30_000);
  assert.equal(parseRetryAfter(new Date(90_000).toUTCString(), 30_000), 60_000);
  assert.equal(parseRetryAfter("soon", 0), undefined);
  assert.equal(parseRetryAfter(null, 0), undefined);
});
