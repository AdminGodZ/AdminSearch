import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { EngineSharedState } from "../src/server/engines/engine-state.ts";
import { EngineHealth } from "../src/server/engines/health.ts";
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
import { EngineBlockedError } from "../src/server/engines/types.ts";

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
function twoTabs({
  respond,
  store,
  cookies,
  persistedCookies,
  makeEngine = fakeEngine,
  engineTimeoutMs,
} = {}) {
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
      engines: [makeEngine("mojeek", label), makeEngine("brave", label)],
      label,
      shared,
      now,
      engineTimeoutMs,
      selectors: () => ({}),
      log: (level, line) => logs.push({ level, line }),
      fetch: async (id, request, options) => {
        calls.push({ id, tab: label, url: request.url });
        return (respond ?? (() => ok()))(id, label, request, options);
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
const tick = () => new Promise((resolve) => setImmediate(resolve));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const chllg = (value, expiresAt = 1_000_000 + 30 * 24 * 60 * 60_000) => ({
  key: "chllg",
  value,
  domain: "www.mojeek.com",
  path: "/",
  expires: new Date(expiresAt).toISOString(),
  hostOnly: true,
});

/** A cookie jar stub for EngineSharedState; `jar` is the live content. */
function fakeCookies(jar = []) {
  const counts = { export: 0, import: 0 };
  return {
    jar,
    counts,
    access: {
      export: async (_engine, names) => {
        counts.export += 1;
        return jar.filter((cookie) => names.includes(cookie.key));
      },
      import: async (_engine, cookies) => {
        counts.import += 1;
        jar.push(...cookies);
        return cookies.length;
      },
    },
  };
}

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

test("a stored ban applies while the cookie read still hangs", async () => {
  const bannedUntil = 1_000_000 + 10 * 60_000;
  const { calls, all } = twoTabs({
    persistedCookies: { mojeek: ["chllg"] },
    cookies: fakeCookies().access,
    store: {
      get: async (key) =>
        key === "mojeek:block"
          ? JSON.stringify({ bannedUntil, banLevel: 1, kind: "forbidden" })
          : new Promise(() => {}),
      set: async () => undefined,
    },
  });

  const result = await all.search(query, { engines: ["mojeek"] });
  assert.equal(runOf(result, "mojeek").status, "skipped");
  assert.deepEqual(calls, [], "no request while the stored ban applies");
  assert.equal(all.health.blocks.get("mojeek").bannedUntil, bannedUntil);
});

test("a stored cookie applies while the ban read still hangs", async () => {
  const events = [];
  const { all } = twoTabs({
    persistedCookies: { mojeek: ["chllg"] },
    cookies: {
      export: async () => [],
      import: async (_engine, cookies) => {
        events.push(`import ${cookies.map(({ key }) => key)}`);
        return cookies.length;
      },
    },
    store: {
      get: async (key) =>
        key === "mojeek:cookies"
          ? JSON.stringify({ cookies: [chllg("stored")] })
          : new Promise(() => {}),
      set: async () => undefined,
    },
    respond: (id) => {
      events.push(`fetch ${id}`);
      return ok();
    },
  });

  await all.search(query, { engines: ["mojeek"] });
  assert.deepEqual(events, ["import chllg", "fetch mojeek"]);
});

/**
 * Tab "all" runs an engine whose warm-up (or challenge solve) is held until
 * `release`; tab "news" meanwhile gets a 403 that bans Mojeek everywhere.
 */
function banDuringRun({ step }) {
  const gate = Promise.withResolvers();
  const makeEngine = (id, label) => {
    const engine = fakeEngine(id);
    if (id !== "mojeek" || label !== "all") return engine;
    if (step === "warm-up") {
      engine.prepare = async (_query, _ctx, sharedFetch) => {
        await sharedFetch({ method: "GET", url: "https://mojeek.test/warm" });
        await sharedFetch({ method: "GET", url: "https://mojeek.test/warm2" });
      };
    } else {
      engine.clearChallenge = async (_response, _ctx, sharedFetch) => {
        await gate.promise;
        if (step === "solve") {
          await sharedFetch({
            method: "GET",
            url: "https://mojeek.test/captcha/challenge",
          });
        }
        return true;
      };
    }
    return engine;
  };
  const tabs = twoTabs({
    makeEngine,
    respond: (_id, label, request) => {
      if (request.url.endsWith("/warm")) return gate.promise.then(() => ok());
      if (label === "news") return status(403);
      return step === "warm-up" ? ok() : status(200, "challenge");
    },
  });
  return { ...tabs, release: () => gate.resolve() };
}

for (const step of ["warm-up", "retry", "solve"]) {
  test(`a run admitted before an engine-wide ban sends nothing more (${step})`, async () => {
    const { calls, logs, all, news, release } = banDuringRun({ step });
    const running = all.search(query, { engines: ["mojeek"] });
    await tick();
    const blocked = await news.search(
      { ...query, query: "other" },
      { engines: ["mojeek"] },
    );
    assert.equal(runOf(blocked, "mojeek").status, "blocked");
    const sent = calls.length;
    release();

    const run = runOf(await running, "mojeek");
    assert.equal(run.status, "skipped");
    assert.equal(run.reason, "suspended after being blocked");
    assert.equal(calls.length, sent, "no request after the ban started");
    assert.equal(all.health.blocks.get("mojeek").banLevel, 1);
    assert.equal(all.health.snapshot("mojeek").consecutiveFailures, 0);
    assert.equal(logs.length, 1, "the suspended run records no failure");
  });
}

test("a probe suspended by an engine-wide ban frees its probe slots", async () => {
  const { clock, shared, all, news, release } = banDuringRun({
    step: "warm-up",
  });
  // A captcha ban on this tab only; its probe is the next run.
  const first = all.health.admit("mojeek");
  all.health.recordFailure(
    "mojeek",
    first.ticket,
    "blocked",
    "captcha",
    "captcha",
  );
  clock.now = Date.parse(all.health.snapshot("mojeek").bannedUntil) + 1;

  const probing = all.search(query, { engines: ["mojeek"] });
  await tick();
  assert.equal(all.health.admit("mojeek").reason, "probing");
  await news.search({ ...query, query: "other" }, { engines: ["mojeek"] });
  release();
  assert.equal(runOf(await probing, "mojeek").status, "skipped");

  // Once the engine-wide ban is over, this tab probes again at once.
  shared.blocks.lift("mojeek");
  const next = all.health.admit("mojeek");
  assert.equal(next.allowed, true);
  assert.equal(next.ticket.probe, true);
});

test("the late result of an expired probe cannot undo its replacement", () => {
  let now = 1_000_000;
  const shared = new EngineSharedState({ now: () => now });
  const a = new EngineHealth(() => now, shared.blocks);
  const b = new EngineHealth(() => now, shared.blocks);
  const first = a.admit("mojeek");
  a.recordFailure("mojeek", first.ticket, "blocked", "403", "forbidden");
  now = shared.blocks.get("mojeek").bannedUntil + 1;

  const stale = a.admit("mojeek");
  assert.equal(stale.ticket.sharedProbe, true);
  now += 61_000;
  const replacement = b.admit("mojeek");
  assert.equal(replacement.allowed, true, "the lease expired");
  assert.equal(b.recordSuccess("mojeek", 100, replacement.ticket), true);

  assert.equal(
    a.recordFailure("mojeek", stale.ticket, "timeout", "timed out"),
    false,
  );
  assert.equal(shared.blocks.get("mojeek").banLevel, 0);
  assert.equal(b.admit("mojeek").allowed, true);
});

test("a stale probe's success does not decide while its replacement runs", () => {
  let now = 1_000_000;
  const shared = new EngineSharedState({ now: () => now });
  const a = new EngineHealth(() => now, shared.blocks);
  const first = a.admit("mojeek");
  a.recordFailure("mojeek", first.ticket, "blocked", "403", "forbidden");
  now = shared.blocks.get("mojeek").bannedUntil + 1;
  const stale = a.admit("mojeek");
  now += 61_000;
  const replacement = a.admit("mojeek");

  assert.equal(a.recordSuccess("mojeek", 100, stale.ticket), false);
  assert.equal(shared.blocks.get("mojeek").banLevel, 1);
  a.recordFailure("mojeek", replacement.ticket, "blocked", "403", "forbidden");
  assert.equal(shared.blocks.get("mojeek").banLevel, 2);
});

test("a probe of both a tab ban and the engine-wide ban leases the tab slot too", () => {
  let now = 1_000_000;
  const shared = new EngineSharedState({ now: () => now });
  const tab = new EngineHealth(() => now, shared.blocks);
  const other = new EngineHealth(() => now, shared.blocks);
  const captcha = tab.admit("mojeek");
  tab.recordFailure("mojeek", captcha.ticket, "blocked", "c", "captcha");
  const forbidden = other.admit("mojeek");
  other.recordFailure("mojeek", forbidden.ticket, "blocked", "f", "forbidden");
  now =
    Math.max(
      shared.blocks.get("mojeek").bannedUntil,
      Date.parse(tab.snapshot("mojeek").bannedUntil),
    ) + 1;

  const lost = tab.admit("mojeek");
  assert.equal(lost.ticket.probe, true);
  assert.equal(lost.ticket.sharedProbe, true);
  assert.equal(tab.admit("mojeek").reason, "probing");
  // The probe never reports back.
  now += 61_000;
  assert.equal(tab.admit("mojeek").allowed, true);
});

test("a failed probe never shortens an engine-wide ban", () => {
  let now = 1_000_000;
  const shared = new EngineSharedState({ now: () => now });
  const health = new EngineHealth(() => now, shared.blocks);
  const first = health.admit("mojeek");
  health.recordFailure("mojeek", first.ticket, "blocked", "403", "forbidden");
  const firstLength = shared.blocks.get("mojeek").bannedUntil - now;
  assert.ok(firstLength >= 10 * 60_000);
  now = shared.blocks.get("mojeek").bannedUntil + 1;

  const probe = health.admit("mojeek");
  health.recordFailure(
    "mojeek",
    probe.ticket,
    "blocked",
    "429",
    "rate-limited",
  );
  const second = shared.blocks.get("mojeek");
  assert.equal(second.banLevel, 2);
  assert.ok(second.bannedUntil - now >= 20 * 60_000, "ten-minute base kept");
  assert.equal(second.kind, "forbidden");
});

test("the ban level is capped so an escalated ban survives a restart", async () => {
  const store = memoryStore();
  const now = 1_000_000;
  const shared = new EngineSharedState({ store, now: () => now });
  for (let i = 0; i < 40; i += 1) shared.blocks.ban("mojeek", now, "forbidden");
  await shared.flush();
  assert.ok(JSON.parse(store.data.get("mojeek:block").value).banLevel <= 32);

  const restarted = new EngineSharedState({ store, now: () => now + 1 });
  await restarted.ready("mojeek");
  const restored = restarted.blocks.get("mojeek");
  assert.ok(restored.banLevel >= 32);
  assert.ok(restored.bannedUntil > now + 60 * 60_000, "still banned");
});

test("cookies from shared challenge work are persisted when it settles", async () => {
  const store = memoryStore();
  const cookies = fakeCookies();
  const makeEngine = (id) => {
    const engine = fakeEngine(id);
    // The solve outlives the run's deadline.
    engine.clearChallenge = async () => {
      await delay(100);
      cookies.jar.push(chllg("late"));
      return true;
    };
    return engine;
  };
  const { shared, all } = twoTabs({
    store,
    makeEngine,
    engineTimeoutMs: 30,
    cookies: cookies.access,
    persistedCookies: { mojeek: ["chllg"] },
    respond: () => status(200, "challenge"),
  });

  const result = await all.search(query, { engines: ["mojeek"] });
  assert.equal(runOf(result, "mojeek").status, "timeout");
  await shared.flush();
  assert.equal(store.data.has("mojeek:cookies"), false);

  await delay(150);
  await shared.flush();
  const saved = store.data.get("mojeek:cookies");
  assert.ok(saved, "persisted without another search");
  assert.equal(JSON.parse(saved.value).cookies[0].value, "late");
});

test("a cookie the jar lost is removed from the store too", async () => {
  const store = memoryStore();
  const cookies = fakeCookies([chllg("old")]);
  const { shared, all } = twoTabs({
    store,
    cookies: cookies.access,
    persistedCookies: { mojeek: ["chllg"] },
  });
  await all.search(query, { engines: ["mojeek"] });
  await shared.flush();
  assert.equal(
    JSON.parse(store.data.get("mojeek:cookies").value).cookies.length,
    1,
  );

  cookies.jar.length = 0;
  await all.search({ ...query, query: "again" }, { engines: ["mojeek"] });
  await shared.flush();
  const saved = store.data.get("mojeek:cookies");
  assert.deepEqual(JSON.parse(saved.value).cookies, []);
  assert.ok(saved.ttlMs >= 1_000 && saved.ttlMs <= 60_000);

  const restarted = fakeCookies();
  const after = new EngineSharedState({
    store,
    cookies: restarted.access,
    persistedCookies: { mojeek: ["chllg"] },
  });
  await after.ready("mojeek");
  assert.deepEqual(restarted.jar, [], "nothing comes back");
});

test("store writes for one key never overlap and keep only the latest value", async () => {
  const sets = [];
  let open = 0;
  let maxOpen = 0;
  const store = {
    get: async () => null,
    set(key, value) {
      const done = Promise.withResolvers();
      open += 1;
      maxOpen = Math.max(maxOpen, open);
      sets.push({ key, value, done });
      return done.promise.finally(() => {
        open -= 1;
      });
    },
  };
  const shared = new EngineSharedState({ store, now: () => 1_000_000 });

  shared.blocks.ban("mojeek", 1_000_000, "forbidden");
  shared.blocks.lift("mojeek");
  shared.blocks.ban("mojeek", 1_000_000, "rate-limited");
  assert.equal(sets.length, 1, "one write in flight");

  sets[0].done.resolve();
  await tick();
  assert.equal(sets.length, 2, "the pending value follows");
  const latest = JSON.parse(sets[1].value);
  assert.equal(latest.banLevel, 1);
  assert.equal(latest.kind, "rate-limited");
  sets[1].done.resolve();
  await shared.flush();
  assert.equal(sets.length, 2, "older pending values were dropped");
  assert.equal(maxOpen, 1);
});

test("cookie saves behind a hanging store stay bounded", async () => {
  let release;
  const sets = [];
  const store = {
    get: async () => null,
    set(key) {
      sets.push(key);
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  };
  const cookies = fakeCookies([chllg("one")]);
  const shared = new EngineSharedState({
    store,
    now: () => 1_000_000,
    cookies: cookies.access,
    persistedCookies: { mojeek: ["chllg"] },
  });

  shared.saveCookies("mojeek");
  await tick();
  cookies.jar.splice(0, 1, chllg("two"));
  for (let i = 0; i < 1_000; i += 1) shared.saveCookies("mojeek");
  await tick();
  assert.equal(sets.length, 1);
  assert.equal(cookies.counts.export, 1);

  release();
  await tick();
  release();
  await shared.flush();
  assert.equal(cookies.counts.export, 2, "one pending save, not a queue");
  assert.equal(sets.length, 2);
});

test("ban log lines never carry a block detail that could hold a URL", async () => {
  const makeEngine = (id) => {
    const engine = fakeEngine(id);
    engine.detectBlock = (response) =>
      response.status === 403
        ? {
            kind: "forbidden",
            detail: "challenge page (HTTP 403 /search?q=secret+query)",
          }
        : response.status === 200 && response.body === "challenge"
          ? { kind: "captcha", detail: "challenge page (HTTP 200)" }
          : null;
    return engine;
  };
  const { logs, all, news } = twoTabs({
    makeEngine,
    respond: (_id, label) =>
      label === "all" ? status(403) : status(200, "challenge"),
  });

  await all.search(query, { engines: ["mojeek"] });
  await news.search(query, { engines: ["brave"] });
  assert.equal(logs.length, 2);
  assert.match(logs[0].line, /\(tab all, forbidden: HTTP 403\)$/u);
  assert.doesNotMatch(logs[0].line, /secret|search|\//u);
  assert.match(logs[1].line, /\(tab news, captcha: HTTP 200\)$/u);
});

test("ban log lines never carry a block detail, even one without URL characters", async () => {
  const makeEngine = (id) => {
    const engine = fakeEngine(id);
    // An adapter that echoes the query in plain text.
    engine.detectBlock = (_response, { request }) => ({
      kind: "captcha",
      detail: `no results for ${new URL(request.url).searchParams.get("q")}`,
    });
    return engine;
  };
  const { logs, all } = twoTabs({
    makeEngine,
    respond: () => status(200, "challenge"),
  });

  await all.search(
    { ...query, query: "private words" },
    { engines: ["mojeek"] },
  );
  assert.equal(logs.length, 1);
  assert.match(
    logs[0].line,
    /^\[engines\] mojeek suspended on this tab for \d+ min \(tab all, captcha: HTTP 200\)$/u,
  );
  assert.doesNotMatch(logs[0].line, /private|words|results/u);
});

const mojeekFixture = (name) =>
  readFileSync(
    new URL(`./fixtures/engines/mojeek/${name}`, import.meta.url),
    "utf8",
  );

/** Two "all" tabs on one runtime with a scripted Mojeek. */
function mojeekTabs(serve) {
  const runtime = createEngineRuntime();
  const paths = [];
  const fetch = async (_id, request) => {
    const url = new URL(request.url);
    paths.push(`${request.method} ${url.pathname}`);
    const reply = (body, code = 200) => ({
      status: code,
      url: request.url,
      headers: new Headers(),
      body,
    });
    return serve(url, reply);
  };
  const options = { fetch, log: () => {} };
  return {
    runtime,
    paths,
    tabs: [
      createTabSearch("all", runtime, options),
      createTabSearch("all", runtime, options),
    ],
    count: (path) => paths.filter((entry) => entry === path).length,
  };
}

for (const retry of ["served", "challenged again"]) {
  test(`a request challenged after another verified retries instead of verifying (${retry})`, async () => {
    let verified = false;
    const lateChallenge = Promise.withResolvers();
    const { tabs, count } = mojeekTabs(async (url, reply) => {
      if (url.pathname === "/captcha/challenge")
        return reply(mojeekFixture("captcha-challenge.json"));
      if (url.pathname === "/captcha/verify") {
        verified = true;
        return reply('{"ok":true,"verified":true}');
      }
      const late = url.searchParams.get("q") === "late";
      if (!verified) {
        // Sent before the verification; its answer arrives after it.
        if (late) await lateChallenge.promise;
        return reply(mojeekFixture("altcha-challenge.html"));
      }
      return late && retry === "challenged again"
        ? reply(mojeekFixture("altcha-challenge.html"))
        : reply(mojeekFixture("rust-page1.html"));
    });

    const late = tabs[1].search(
      { ...query, query: "late" },
      { engines: ["mojeek"] },
    );
    await tick();
    const first = await tabs[0].search(query, { engines: ["mojeek"] });
    assert.equal(runOf(first, "mojeek").status, "ok");
    lateChallenge.resolve();

    const run = runOf(await late, "mojeek");
    assert.equal(count("POST /captcha/verify"), 1, "verified once");
    assert.equal(count("GET /captcha/challenge"), 1);
    assert.equal(count("GET /search"), 4, "one retry each");
    if (retry === "served") assert.equal(run.status, "ok");
    else assert.equal(run.reason, "blocked (captcha)");
  });
}

for (const [endpoint, code, kind] of [
  ["challenge", 429, "rate-limited"],
  ["verify", 403, "forbidden"],
]) {
  test(`a ${code} from Mojeek's ${endpoint} endpoint bans Mojeek on every tab`, async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    let arrived = 0;
    const bothArrived = Promise.withResolvers();
    const { runtime, tabs, paths } = mojeekTabs(async (url, reply) => {
      if (url.pathname === "/captcha/challenge")
        return endpoint === "challenge"
          ? reply("", code)
          : reply(mojeekFixture("captcha-challenge.json"));
      if (url.pathname === "/captcha/verify") return reply("", code);
      arrived += 1;
      if (arrived === 2) bothArrived.resolve();
      await bothArrived.promise;
      return reply(mojeekFixture("altcha-challenge.html"));
    });

    try {
      const runs = await Promise.all(
        tabs.map((tab, index) =>
          tab.search({ ...query, query: `q${index}` }, { engines: ["mojeek"] }),
        ),
      );
      for (const result of runs)
        assert.equal(runOf(result, "mojeek").reason, `blocked (${kind})`);
      const block = runtime.shared.blocks.get("mojeek");
      assert.equal(block.banLevel, 1, "one ban, not one per waiter");
      assert.equal(block.kind, kind);

      const sent = paths.length;
      const later = await createTabSearch("all", runtime, {
        fetch: async () => {
          throw new Error("must not be called");
        },
        log: () => {},
      }).search({ ...query, query: "later" }, { engines: ["mojeek"] });
      assert.equal(runOf(later, "mojeek").status, "skipped");
      assert.equal(paths.length, sent);
      await delay(10);
      assert.deepEqual(unhandled, []);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
}

test("a network block from shared challenge work that outlives every waiter bans Mojeek once on every tab", async () => {
  const work = Promise.withResolvers();
  // Both tabs wait for the same solve, as with Mojeek's shared session.
  work.promise.catch(() => undefined);
  const makeEngine = (id) => {
    const engine = fakeEngine(id);
    if (id === "mojeek") engine.clearChallenge = () => work.promise;
    return engine;
  };
  const { calls, logs, all, news, shared } = twoTabs({
    makeEngine,
    engineTimeoutMs: 20,
    respond: () => status(200, "challenge"),
  });

  const [first, second] = await Promise.all([
    all.search(query, { engines: ["mojeek"] }),
    news.search({ ...query, query: "other" }, { engines: ["mojeek"] }),
  ]);
  assert.equal(runOf(first, "mojeek").status, "timeout");
  assert.equal(runOf(second, "mojeek").status, "timeout");
  assert.equal(shared.blocks.get("mojeek").banLevel, 0);

  work.reject(
    new EngineBlockedError("mojeek", {
      kind: "rate-limited",
      detail: "HTTP 429 (challenge endpoint) for rust",
      status: 429,
      endpoint: "challenge",
    }),
  );
  await tick();
  assert.equal(shared.blocks.get("mojeek").banLevel, 1, "one ban, not two");
  assert.equal(shared.blocks.get("mojeek").kind, "rate-limited");

  const sent = calls.length;
  const later = await news.search(
    { ...query, query: "later" },
    { engines: ["mojeek"] },
  );
  assert.equal(runOf(later, "mojeek").status, "skipped");
  assert.equal(calls.length, sent, "nothing sent during the ban");
  const bans = logs.filter(({ line }) => /every tab/u.test(line));
  assert.equal(bans.length, 1);
  assert.match(
    bans[0].line,
    /^\[engines\] mojeek suspended on every tab for \d+ (s|min) \(tab (all|news), rate-limited: HTTP 429, challenge endpoint\)$/u,
  );
});

test("a redirect hop after another tab's 403 is not sent", async () => {
  const gate = Promise.withResolvers();
  const hops = [];
  const { calls, all, news } = twoTabs({
    respond: async (id, label, _request, options) => {
      if (id !== "mojeek") return ok();
      if (label === "news") return status(403);
      // The transport got a redirect for tab "all" and checks before the
      // next hop, as engineFetch does.
      await gate.promise;
      options.checkAdmission?.();
      hops.push(label);
      return ok();
    },
  });

  const running = all.search(query, { engines: ["mojeek"] });
  await tick();
  const blocked = await news.search(
    { ...query, query: "other" },
    { engines: ["mojeek"] },
  );
  assert.equal(runOf(blocked, "mojeek").status, "blocked");
  gate.resolve();

  const run = runOf(await running, "mojeek");
  assert.equal(run.status, "skipped");
  assert.equal(run.reason, "suspended after being blocked");
  assert.deepEqual(hops, [], "no hop sent during the ban");
  assert.equal(calls.length, 2);
  assert.equal(all.health.blocks.get("mojeek").banLevel, 1);
});

test("a superseded probe changes neither breaker", () => {
  let now = 1_000_000;
  const shared = new EngineSharedState({ now: () => now });
  const a = new EngineHealth(() => now, shared.blocks);
  const b = new EngineHealth(() => now, shared.blocks);

  // A tab-only probe whose replacement recovered reports a late 403.
  const captcha = a.admit("mojeek");
  a.recordFailure("mojeek", captcha.ticket, "blocked", "c", "captcha");
  now = Date.parse(a.snapshot("mojeek").bannedUntil) + 1;
  const staleTab = a.admit("mojeek");
  assert.equal(staleTab.ticket.probe, true);
  assert.equal(staleTab.ticket.sharedProbe, false);
  now += 61_000;
  const tabReplacement = a.admit("mojeek");
  a.recordSuccess("mojeek", 100, tabReplacement.ticket);
  assert.equal(
    a.recordFailure("mojeek", staleTab.ticket, "blocked", "f", "forbidden"),
    false,
  );
  assert.equal(shared.blocks.get("mojeek").banLevel, 0, "no engine-wide ban");
  assert.equal(b.admit("mojeek").allowed, true);

  // A shared-only probe whose replacement lifted the ban reports a captcha.
  const forbidden = b.admit("mojeek");
  b.recordFailure("mojeek", forbidden.ticket, "blocked", "f", "forbidden");
  now = shared.blocks.get("mojeek").bannedUntil + 1;
  const staleShared = a.admit("mojeek");
  assert.equal(staleShared.ticket.probe, false);
  assert.equal(staleShared.ticket.sharedProbe, true);
  now += 61_000;
  const sharedReplacement = b.admit("mojeek");
  assert.equal(
    b.recordSuccess("mojeek", 100, sharedReplacement.ticket),
    true,
    "the replacement lifted the engine-wide ban",
  );
  assert.equal(
    a.recordFailure("mojeek", staleShared.ticket, "blocked", "c", "captcha"),
    false,
  );
  assert.equal(a.snapshot("mojeek").state, "ok", "the tab is not banned");
  assert.equal(a.admit("mojeek").allowed, true);
});

test("a tab probe that gets a network block also doubles the tab's own ban", () => {
  let now = 1_000_000;
  const shared = new EngineSharedState({ now: () => now });
  const health = new EngineHealth(() => now, shared.blocks);
  const first = health.admit("mojeek");
  health.recordFailure("mojeek", first.ticket, "blocked", "c", "captcha");
  now = Date.parse(health.snapshot("mojeek").bannedUntil) + 1;
  const probeAt = now;

  const probe = health.admit("mojeek");
  assert.equal(probe.ticket.probe, true);
  assert.equal(
    health.recordFailure(
      "mojeek",
      probe.ticket,
      "blocked",
      "429",
      "rate-limited",
    ),
    true,
  );
  const sharedBan = shared.blocks.get("mojeek");
  assert.equal(sharedBan.banLevel, 1);
  assert.ok(sharedBan.bannedUntil - probeAt <= 2.2 * 60_000);

  // The two-minute engine-wide ban ends; the tab's doubled captcha ban does not.
  now = sharedBan.bannedUntil + 1;
  const after = health.admit("mojeek");
  assert.equal(after.allowed, false);
  assert.equal(after.reason, "banned");
  assert.ok(after.retryAt - probeAt >= 20 * 60_000, "ten-minute base doubled");
  assert.equal(health.snapshot("mojeek").banLevel, 2);
});

test("a cookie removal that the store refused once is retried", async () => {
  let failNext = false;
  const store = memoryStore();
  const set = store.set;
  store.set = async (key, value, ttlMs) => {
    if (failNext) {
      failNext = false;
      throw new Error("store briefly down");
    }
    return set(key, value, ttlMs);
  };
  const cookies = fakeCookies([chllg("old")]);
  const shared = new EngineSharedState({
    store,
    now: () => 1_000_000,
    cookies: cookies.access,
    persistedCookies: { mojeek: ["chllg"] },
  });

  shared.saveCookies("mojeek");
  await shared.flush();
  assert.equal(
    JSON.parse(store.data.get("mojeek:cookies").value).cookies[0].value,
    "old",
  );

  cookies.jar.length = 0;
  failNext = true;
  shared.saveCookies("mojeek");
  await shared.flush();
  assert.equal(
    JSON.parse(store.data.get("mojeek:cookies").value).cookies.length,
    1,
    "the failed write left the old cookie",
  );

  shared.saveCookies("mojeek");
  await shared.flush();
  assert.deepEqual(
    JSON.parse(store.data.get("mojeek:cookies").value).cookies,
    [],
    "the next save removes it",
  );
});

test("a failing cookie import does not end the wait for a stored ban", async () => {
  const bannedUntil = 1_000_000 + 10 * 60_000;
  const banRead = Promise.withResolvers();
  const { calls, all } = twoTabs({
    persistedCookies: { mojeek: ["chllg"] },
    cookies: {
      export: async () => [],
      import: async () => {
        // The ban read arrives just after the import failed.
        setImmediate(() =>
          banRead.resolve(
            JSON.stringify({ bannedUntil, banLevel: 1, kind: "forbidden" }),
          ),
        );
        throw new Error("jar unavailable");
      },
    },
    store: {
      get: async (key) =>
        key === "mojeek:block"
          ? banRead.promise
          : JSON.stringify({ cookies: [chllg("stored")] }),
      set: async () => undefined,
    },
  });

  const result = await all.search(query, { engines: ["mojeek"] });
  assert.equal(runOf(result, "mojeek").status, "skipped");
  assert.deepEqual(calls, [], "no request before the stored ban applied");
});
