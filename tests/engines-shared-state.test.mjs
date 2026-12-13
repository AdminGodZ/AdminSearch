import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { EngineSharedState } from "../src/server/engines/engine-state.ts";
import {
  exportEngineCookies,
  importEngineCookies,
  resetEngineClient,
} from "../src/server/engines/http.ts";
import {
  createEngineRuntime,
  createTabSearch,
} from "../src/server/engines/index.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";

// Every upstream is a stub: these tests never reach the network.

const query = { query: "rust", page: 1, safeSearch: 1 };
const ok = (url = "https://x.test/") => ({
  status: 200,
  url,
  headers: new Headers(),
  body: JSON.stringify({
    results: [{ url: "https://ok.test/", title: "OK" }],
    suggestions: [],
    hasMore: false,
  }),
});
const status = (code, body = "") => ({
  status: code,
  url: "https://x.test/",
  headers: new Headers(),
  body,
});

function fakeEngine(id) {
  return {
    id,
    displayName: id,
    weight: 1,
    createSession: () => ({}),
    buildRequest: (q) => ({
      method: "GET",
      url: `https://${id}.test/?q=${encodeURIComponent(q.query)}&p=${q.page}`,
    }),
    detectBlock: (response) => {
      if (response.status === 403)
        return { kind: "forbidden", detail: "HTTP 403" };
      if (response.status === 429)
        return { kind: "rate-limited", detail: "HTTP 429" };
      if (response.body === "challenge")
        return { kind: "captcha", detail: "challenge page" };
      return null;
    },
    parse: (body) => JSON.parse(body),
  };
}

/** Two tabs of one process, each with its own MetaSearch and health. */
function twoTabs({ respond, store, cookies, persistedCookies } = {}) {
  const clock = { now: 1_000_000 };
  const now = () => clock.now;
  const shared = new EngineSharedState({
    now,
    store,
    cookies,
    persistedCookies,
  });
  const calls = [];
  const logs = [];
  const tab = (label) =>
    new MetaSearch({
      engines: [fakeEngine("mojeek"), fakeEngine("brave")],
      label,
      shared,
      now,
      selectors: () => ({}),
      log: (level, line) => logs.push({ level, line }),
      fetch: async (id, request) => {
        calls.push({ id, tab: label, url: request.url });
        return (respond ?? (() => ok()))(id, label, request);
      },
    });
  return { clock, shared, calls, logs, all: tab("all"), news: tab("news") };
}

function memoryStore() {
  const data = new Map();
  const writes = [];
  return {
    data,
    writes,
    async get(key) {
      const entry = data.get(key);
      return entry ? entry.value : null;
    },
    async set(key, value, ttlMs) {
      writes.push({ key, value, ttlMs });
      data.set(key, { value, ttlMs });
    },
  };
}

const runOf = (result, engine) =>
  result.engines.find((run) => run.engine === engine);

test("a forbidden block on one tab suspends the engine on every tab", async () => {
  const { calls, logs, all, news } = twoTabs({
    respond: (id, tab) =>
      id === "mojeek" && tab === "all" ? status(403) : ok(),
  });

  const first = await all.search(query, { engines: ["mojeek"] });
  assert.equal(runOf(first, "mojeek").status, "blocked");

  const other = await news.search(query, { engines: ["mojeek", "brave"] });
  assert.equal(runOf(other, "mojeek").status, "skipped");
  assert.equal(runOf(other, "brave").status, "ok");
  assert.deepEqual(
    calls.map(({ id, tab }) => `${tab} ${id}`),
    ["all mojeek", "news brave"],
  );
  assert.equal(news.health.snapshot("mojeek").state, "banned");
  assert.equal(news.health.available("mojeek"), 0);

  assert.equal(logs.length, 1);
  assert.equal(logs[0].level, "warn");
  assert.match(
    logs[0].line,
    /^\[engines\] mojeek suspended on every tab for \d+ min \(tab all, forbidden: HTTP 403\)$/u,
  );
  assert.doesNotMatch(logs[0].line, /rust/u, "never logs the query");
});

test("after a shared ban one probe runs across tabs and its success lifts the ban everywhere", async () => {
  let release;
  let probeCalls = 0;
  const { clock, calls, logs, all, news } = twoTabs({
    respond: (id) => {
      if (id !== "mojeek") return ok();
      if (calls.length === 1) return status(429);
      probeCalls += 1;
      if (probeCalls > 1) return ok();
      return new Promise((resolve) => {
        release = () => resolve(ok());
      });
    },
  });

  await all.search(query, { engines: ["mojeek"] });
  assert.equal(all.health.blocks.get("mojeek").banLevel, 1);
  clock.now += 6 * 60_000;

  const probe = all.search(
    { ...query, query: "probe" },
    { engines: ["mojeek"] },
  );
  await new Promise((resolve) => setImmediate(resolve));
  const waiting = await news.search(
    { ...query, query: "other" },
    { engines: ["mojeek"] },
  );
  assert.equal(runOf(waiting, "mojeek").status, "skipped");
  assert.equal(probeCalls, 1, "only one probe across all tabs");

  release();
  assert.equal(runOf(await probe, "mojeek").status, "ok");
  assert.equal(all.health.blocks.get("mojeek").banLevel, 0);
  assert.equal(news.health.snapshot("mojeek").state, "ok");

  const after = await news.search(
    { ...query, query: "after" },
    { engines: ["mojeek"] },
  );
  assert.equal(runOf(after, "mojeek").status, "ok");
  assert.equal(probeCalls, 2);
  assert.deepEqual(
    logs.map(({ level }) => level),
    ["warn", "info"],
  );
  assert.equal(
    logs[1].line,
    "[engines] mojeek: engine-wide ban lifted by a successful probe (tab all)",
  );
});

test("a failed shared probe doubles the ban for every tab", async () => {
  const { clock, all, news } = twoTabs({
    respond: (id) => (id === "mojeek" ? status(403) : ok()),
  });

  await all.search(query, { engines: ["mojeek"] });
  const first = all.health.blocks.get("mojeek");
  const firstLength = first.bannedUntil - clock.now;
  clock.now = first.bannedUntil + 1;

  const probe = await news.search(
    { ...query, query: "probe" },
    { engines: ["mojeek"] },
  );
  assert.equal(runOf(probe, "mojeek").status, "blocked");
  const second = news.health.blocks.get("mojeek");
  assert.equal(second.banLevel, 2);
  assert.ok(second.bannedUntil - clock.now >= firstLength * 1.8);
  assert.equal(all.health.snapshot("mojeek").state, "banned");
});

test("requests admitted before a shared ban neither lift nor escalate it", async () => {
  const { shared } = twoTabs();
  let now = 0;
  const { EngineHealth } = await import("../src/server/engines/health.ts");
  const a = new EngineHealth(() => now, shared.blocks);
  const b = new EngineHealth(() => now, shared.blocks);
  const early = b.admit("mojeek");
  const blocked = a.admit("mojeek");

  assert.equal(
    a.recordFailure("mojeek", blocked.ticket, "blocked", "403", "forbidden"),
    true,
  );
  const { bannedUntil } = shared.blocks.get("mojeek");
  assert.equal(b.recordSuccess("mojeek", 100, early.ticket), false);
  assert.equal(
    b.recordFailure("mojeek", early.ticket, "blocked", "403", "forbidden"),
    false,
  );
  assert.equal(shared.blocks.get("mojeek").banLevel, 1);
  assert.equal(shared.blocks.get("mojeek").bannedUntil, bannedUntil);
  now += 1;
  assert.equal(b.admit("mojeek").allowed, false);
});

test("a captcha block stays on its own tab", async () => {
  const { calls, all, news } = twoTabs({
    respond: (_id, tab) => (tab === "all" ? status(200, "challenge") : ok()),
  });

  const blocked = await all.search(query, { engines: ["mojeek"] });
  assert.equal(runOf(blocked, "mojeek").reason, "blocked (captcha)");
  assert.equal(all.health.snapshot("mojeek").state, "banned");

  const other = await news.search(query, { engines: ["mojeek"] });
  assert.equal(runOf(other, "mojeek").status, "ok");
  assert.equal(news.health.snapshot("mojeek").state, "ok");
  assert.equal(all.health.blocks.get("mojeek").banLevel, 0);
  assert.equal(calls.length, 2);
});

test("a persisted ban keeps a fresh process completely silent towards the engine", async () => {
  const store = memoryStore();
  const before = twoTabs({
    store,
    respond: (id) => (id === "mojeek" ? status(403) : ok()),
  });
  await before.all.search(query, { engines: ["mojeek"] });
  await before.shared.flush();
  const saved = store.data.get("mojeek:block");
  assert.ok(saved, "ban written to the store");
  const ban = JSON.parse(saved.value);
  assert.equal(ban.banLevel, 1);
  assert.equal(ban.kind, "forbidden");
  assert.ok(
    saved.ttlMs > ban.bannedUntil - 1_000_000,
    "level outlives the ban",
  );

  // A restart: new runtime and registries with the real tab wiring.
  const calls = [];
  const runtime = createEngineRuntime({ store, now: () => 1_000_000 });
  const fetch = async (id, request) => {
    calls.push(id);
    return status(500, request.url);
  };
  for (const tab of ["all", "news", "videos"]) {
    const search = createTabSearch(tab, runtime, {
      fetch,
      now: () => 1_000_000,
      log: () => {},
    });
    const result = await search.search(query, { engines: ["mojeek"] });
    assert.equal(runOf(result, "mojeek").status, "skipped", tab);
  }
  assert.deepEqual(calls, [], "no upstream request while banned");

  // After the ban, the restored level makes the next ban longer.
  const later = new EngineSharedState({
    store,
    now: () => ban.bannedUntil + 1,
  });
  await later.ready("mojeek");
  assert.equal(later.blocks.get("mojeek").banLevel, 1);
});

test("a lifted ban is written back so a restart does not restore it", async () => {
  const store = memoryStore();
  const { clock, shared, all } = twoTabs({
    store,
    respond: (_id, _tab, request) =>
      request.url.includes("first") ? status(403) : ok(),
  });
  await all.search({ ...query, query: "first" }, { engines: ["mojeek"] });
  clock.now = shared.blocks.get("mojeek").bannedUntil + 1;
  await all.search({ ...query, query: "second" }, { engines: ["mojeek"] });
  await shared.flush();
  const saved = JSON.parse(store.data.get("mojeek:block").value);
  assert.equal(saved.banLevel, 0);

  const restarted = new EngineSharedState({ store, now: () => clock.now });
  await restarted.ready("mojeek");
  assert.equal(restarted.blocks.get("mojeek").banLevel, 0);
});

test("verification cookies round-trip through the store without being logged", async () => {
  const store = memoryStore();
  const expires = new Date(1_000_000 + 30 * 24 * 60 * 60_000);
  const jarA = [];
  const cookiesA = {
    export: async (_engine, names) =>
      jarA.filter((cookie) => names.includes(cookie.key)),
    import: async () => 0,
  };
  const before = twoTabs({
    store,
    cookies: cookiesA,
    persistedCookies: { mojeek: ["chllg"] },
    respond: () => {
      // The ALTCHA verify sets the cookie in the engine's jar.
      jarA.splice(0, jarA.length, {
        key: "chllg",
        value: "secret-cookie-value",
        domain: "www.mojeek.com",
        path: "/",
        expires: expires.toISOString(),
        hostOnly: true,
      });
      return ok();
    },
  });
  await before.all.search(query, { engines: ["mojeek", "brave"] });
  await before.shared.flush();

  const saved = store.data.get("mojeek:cookies");
  assert.ok(saved, "cookie persisted");
  assert.equal(store.data.has("brave:cookies"), false, "only opted-in engines");
  assert.ok(saved.ttlMs <= expires.getTime() - 1_000_000);
  assert.ok(saved.ttlMs > 29 * 24 * 60 * 60_000);
  assert.equal(JSON.parse(saved.value).cookies[0].value, "secret-cookie-value");
  for (const { line } of before.logs)
    assert.doesNotMatch(line, /secret-cookie-value/u);

  // An unchanged cookie is not written again.
  const writes = store.writes.length;
  await before.all.search(
    { ...query, query: "again" },
    { engines: ["mojeek"] },
  );
  await before.shared.flush();
  assert.equal(store.writes.length, writes);

  // A restarted process loads the cookie before its first request.
  const events = [];
  const after = twoTabs({
    store,
    persistedCookies: { mojeek: ["chllg"] },
    cookies: {
      export: async () => [],
      import: async (engine, cookies, names) => {
        events.push(`import ${engine} ${cookies.map((c) => c.key)} ${names}`);
        return cookies.length;
      },
    },
    respond: (id) => {
      events.push(`fetch ${id}`);
      return ok();
    },
  });
  await after.news.search(query, { engines: ["mojeek"] });
  assert.deepEqual(events, ["import mojeek chllg chllg", "fetch mojeek"]);
});

test("the engine cookie jar exports and imports only named, live cookies", async () => {
  const future = new Date(Date.now() + 86_400_000).toISOString();
  const past = new Date(Date.now() - 1_000).toISOString();
  const cookie = (key, value, expires = future) => ({
    key,
    value,
    domain: "www.mojeek.com",
    path: "/",
    expires,
    hostOnly: true,
  });
  resetEngineClient("mojeek");

  assert.equal(
    await importEngineCookies(
      "mojeek",
      [
        cookie("chllg", "one"),
        cookie("other", "x"),
        cookie("chllg2", "old", past),
        "garbage",
      ],
      ["chllg", "chllg2"],
    ),
    1,
  );
  const exported = await exportEngineCookies("mojeek", ["chllg", "other"]);
  assert.deepEqual(
    exported.map(({ key, value }) => [key, value]),
    [["chllg", "one"]],
  );

  // A cookie this process already has is newer than a stored one.
  assert.equal(
    await importEngineCookies("mojeek", [cookie("chllg", "stale")], ["chllg"]),
    0,
  );
  assert.equal(
    (await exportEngineCookies("mojeek", ["chllg"]))[0].value,
    "one",
  );
  resetEngineClient("mojeek");
});

test("a slow, failing or throwing store never breaks or stalls a search", async () => {
  const stores = {
    hanging: {
      get: () => new Promise(() => {}),
      set: () => new Promise(() => {}),
    },
    rejecting: {
      get: async () => {
        throw new Error("down");
      },
      set: async () => {
        throw new Error("down");
      },
    },
    throwing: {
      get() {
        throw new Error("sync");
      },
      set() {
        throw new Error("sync");
      },
    },
    corrupt: { get: async () => "{not json", set: async () => undefined },
  };

  for (const [name, store] of Object.entries(stores)) {
    const { all, news } = twoTabs({
      store,
      persistedCookies: { mojeek: ["chllg"] },
      cookies: { export: async () => [], import: async () => 0 },
      respond: (id) =>
        id === "mojeek" && name !== "corrupt" ? status(403) : ok(),
    });
    const started = performance.now();
    const first = await all.search(query, { engines: ["mojeek", "brave"] });
    const firstMs = performance.now() - started;
    assert.equal(runOf(first, "brave").status, "ok", name);
    assert.ok(firstMs < 1_000, `${name}: first search took ${firstMs} ms`);

    const again = performance.now();
    const second = await news.search(
      { ...query, query: "second" },
      { engines: ["brave"] },
    );
    assert.equal(runOf(second, "brave").status, "ok", name);
    assert.ok(
      performance.now() - again < 100,
      `${name}: only the first request waits for the store`,
    );
  }
});

test("two cold tabs hitting Mojeek's challenge at once cause exactly one solve", async () => {
  const fixture = (name) =>
    readFileSync(
      new URL(`./fixtures/engines/mojeek/${name}`, import.meta.url),
      "utf8",
    );
  const runtime = createEngineRuntime();
  const paths = [];
  let verified = false;
  let arrived = 0;
  const bothArrived = Promise.withResolvers();
  const fetch = async (_id, request) => {
    const url = new URL(request.url);
    paths.push(`${request.method} ${url.pathname}`);
    const response = (body) => ({
      status: 200,
      url: request.url,
      headers: new Headers(),
      body,
    });
    if (url.pathname === "/captcha/challenge")
      return response(fixture("captcha-challenge.json"));
    if (url.pathname === "/captcha/verify") {
      verified = true;
      return response('{"ok":true,"verified":true}');
    }
    if (!verified) {
      // Both tabs are challenged before either solve could finish.
      arrived += 1;
      if (arrived === 2) bothArrived.resolve();
      await bothArrived.promise;
      return response(fixture("altcha-challenge.html"));
    }
    return response(
      url.searchParams.get("fmt") === "news"
        ? '<div class="news-results"><section class="news-search-result"><article><h2><a href="https://paper.test/a">A</a></h2></article></section></div>'
        : fixture("rust-page1.html"),
    );
  };
  const options = { fetch, log: () => {} };
  const [web, news] = await Promise.all([
    createTabSearch("all", runtime, options).search(query, {
      engines: ["mojeek"],
    }),
    createTabSearch("news", runtime, options).search(query, {
      engines: ["mojeek"],
    }),
  ]);

  assert.equal(runOf(web, "mojeek").status, "ok");
  assert.equal(runOf(news, "mojeek").status, "ok");
  assert.equal(
    paths.filter((path) => path === "GET /captcha/challenge").length,
    1,
  );
  assert.equal(
    paths.filter((path) => path === "POST /captcha/verify").length,
    1,
  );
});

test("only engines known to ban the whole network share a ban across tabs", async () => {
  const clock = { now: 1_000_000 };
  const shared = new EngineSharedState({
    now: () => clock.now,
    networkBanEngines: ["mojeek"],
  });
  const calls = [];
  const tab = (label) =>
    new MetaSearch({
      engines: [fakeEngine("mojeek"), fakeEngine("duckduckgo")],
      label,
      shared,
      now: () => clock.now,
      selectors: () => ({}),
      log: () => {},
      // The videos tab is refused; every other tab is served.
      fetch: async (id) => {
        calls.push(`${label}:${id}`);
        return label === "videos" ? status(403) : ok();
      },
    });
  const videos = tab("videos");
  const all = tab("all");
  const blocked = await videos.search(query);

  assert.equal(runOf(blocked, "duckduckgo").status, "blocked");
  assert.equal(runOf(blocked, "mojeek").status, "blocked");

  // DuckDuckGo answers 403 for one endpoint (a stale video token): the web
  // tab keeps working. Mojeek's 403 is a network ban: silent everywhere.
  const web = await all.search(query);
  assert.equal(runOf(web, "duckduckgo").status, "ok");
  assert.equal(runOf(web, "mojeek").status, "skipped");
  assert.deepEqual(calls, [
    "videos:mojeek",
    "videos:duckduckgo",
    "all:duckduckgo",
  ]);

  // The refused tab itself still backs off as before.
  const again = await videos.search({ ...query, query: "other" });
  assert.equal(runOf(again, "duckduckgo").status, "skipped");
  assert.equal(shared.blocks.get("duckduckgo").bannedUntil, 0);
});

test("the app's runtime shares network bans for Mojeek only", async () => {
  const runtime = createEngineRuntime();

  assert.equal(runtime.shared.blocks.covers("mojeek"), true);
  for (const engine of ["duckduckgo", "brave", "startpage", "bing"])
    assert.equal(runtime.shared.blocks.covers(engine), false, engine);
});
