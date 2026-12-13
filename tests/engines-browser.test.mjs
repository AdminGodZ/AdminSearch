import assert from "node:assert/strict";
import test from "node:test";
import {
  BrowserLane,
  browserLaneConfig,
  resetBrowserLaneAvailability,
} from "../src/server/engines/browser.ts";
import {
  duckBrowserRequest,
  duckduckgoImages,
} from "../src/server/engines/images.ts";
import { duckduckgoNews } from "../src/server/engines/news.ts";
import { duckduckgoVideos } from "../src/server/engines/videos.ts";

const config = {
  executable: "/usr/bin/chromium",
  noSandbox: true,
  idleMs: 60_000,
  extraArgs: [],
};
const feed = JSON.stringify({
  results: [{ title: "one" }],
  next: "i.js?s=100",
});
const pageRequest = (overrides = {}) => ({
  method: "GET",
  url: "https://duckduckgo.com/?q=test&iax=images&ia=images",
  browser: { capture: "/i.js", ...overrides },
});

/**
 * Stands in for Chromium: answers protocol commands and, on navigation,
 * plays the network events the given script describes.
 */
function fakeBrowser(script = {}) {
  const sent = [];
  const listeners = new Map();
  const open = new Set();
  let nextTarget = 0;
  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  const emit = (sessionId, method, params) => {
    for (const listener of listeners.get(sessionId) ?? [])
      listener({ sessionId, method, params });
  };
  const browser = {
    sent,
    open,
    peakOpen: 0,
    closeCalls: 0,
    closed,
    crash: () => resolveClosed(),
    close() {
      browser.closeCalls += 1;
      resolveClosed();
    },
    listen(sessionId, listener) {
      const set = listeners.get(sessionId) ?? new Set();
      set.add(listener);
      listeners.set(sessionId, set);
      return () => set.delete(listener);
    },
    async send(method, params = {}, sessionId) {
      sent.push({ method, params, sessionId });

      if (method === "Target.createTarget") {
        nextTarget += 1;
        open.add(`t${nextTarget}`);
        browser.peakOpen = Math.max(browser.peakOpen, open.size);
        return { targetId: `t${nextTarget}` };
      }

      if (method === "Target.attachToTarget")
        return { sessionId: `s-${params.targetId}` };

      if (method === "Target.closeTarget") {
        open.delete(params.targetId);
        return {};
      }

      if (method === "Page.navigate") {
        const document = script.document ?? { status: 200 };
        queueMicrotask(async () => {
          emit(sessionId, "Network.responseReceived", {
            requestId: "doc",
            type: "Document",
            response: { url: params.url, status: document.status, headers: {} },
          });
          emit(sessionId, "Network.loadingFinished", { requestId: "doc" });
          if (script.hang) return;
          await script.beforeFeed?.();
          emit(sessionId, "Network.responseReceived", {
            requestId: "other",
            type: "Script",
            response: {
              url: "https://duckduckgo.com/dist/app.js",
              status: 200,
              headers: {},
            },
          });
          if (document.status !== 200) return;
          emit(sessionId, "Network.responseReceived", {
            requestId: "feed",
            type: "XHR",
            response: {
              url: "https://duckduckgo.com/i.js?o=json&q=test&vqd=4-1&jsa=abc",
              status: script.feedStatus ?? 200,
              headers: { "content-type": "application/json" },
            },
          });
          emit(sessionId, "Network.loadingFinished", { requestId: "feed" });
        });
        return {};
      }

      if (method === "Network.getResponseBody") {
        return params.requestId === "doc"
          ? { body: "<html>challenge</html>", base64Encoded: false }
          : {
              body: Buffer.from(script.feedBody ?? feed).toString("base64"),
              base64Encoded: true,
            };
      }

      if (method === "Runtime.evaluate")
        return {
          result: {
            value: JSON.stringify({ status: 200, body: '{"results":[]}' }),
          },
        };

      return {};
    },
  };
  return browser;
}

function laneWith(script, overrides = {}) {
  const browsers = [];
  const lane = new BrowserLane({
    config: { ...config, ...overrides },
    launch: async () => {
      const browser = fakeBrowser(script);
      browsers.push(browser);
      return browser;
    },
  });
  return { lane, browsers };
}

test("the lane is off unless a browser is configured", () => {
  assert.equal(browserLaneConfig({}), undefined);
  assert.deepEqual(
    browserLaneConfig({
      ENGINE_BROWSER_PATH: " /usr/bin/chromium ",
      ENGINE_BROWSER_XVFB: "/usr/bin/Xvfb",
      ENGINE_BROWSER_NO_SANDBOX: "1",
      ENGINE_BROWSER_IDLE_MS: "5000",
      ENGINE_BROWSER_ARGS: "--a  --b=1",
    }),
    {
      executable: "/usr/bin/chromium",
      xvfb: "/usr/bin/Xvfb",
      noSandbox: true,
      idleMs: 5000,
      extraArgs: ["--a", "--b=1"],
    },
  );
  assert.equal(
    browserLaneConfig({
      ENGINE_BROWSER_PATH: "/x",
      ENGINE_BROWSER_IDLE_MS: "0",
    }).idleMs,
    60_000,
  );
});

test("the lane returns the response the page received and closes the tab", async () => {
  const { lane, browsers } = laneWith();
  const response = await lane.fetch(
    pageRequest({ block: ["*://external-content.duckduckgo.com/*"] }),
  );
  const [browser] = browsers;

  assert.equal(response.status, 200);
  assert.equal(response.body, feed);
  assert.equal(new URL(response.url).pathname, "/i.js");
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.deepEqual(
    browser.sent.find(({ method }) => method === "Network.setBlockedURLs")
      .params,
    { urls: ["*://external-content.duckduckgo.com/*"] },
  );
  assert.equal(browser.open.size, 0);
  // Nothing is evaluated in the page for a plain first page.
  assert.equal(
    browser.sent.some(({ method }) => method === "Runtime.evaluate"),
    false,
  );
  await lane.close();
  assert.equal(browser.closeCalls, 1);
});

test("a challenge document is handed to the engine as it is", async () => {
  const { lane } = laneWith({ document: { status: 202 } });
  const response = await lane.fetch(pageRequest({ refetch: { s: "100" } }));

  assert.equal(response.status, 202);
  assert.equal(response.body, "<html>challenge</html>");
  assert.equal(duckduckgoImages.detectBlock(response, {}).kind, "captcha");
  await lane.close();
});

test("a later page repeats the page's own request with the new offset", async () => {
  const { lane, browsers } = laneWith();
  const response = await lane.fetch(pageRequest({ refetch: { s: "100" } }));
  const evaluate = browsers[0].sent.find(
    ({ method }) => method === "Runtime.evaluate",
  );

  assert.equal(response.body, '{"results":[]}');
  assert.equal(new URL(response.url).searchParams.get("s"), "100");
  // The page's own parameters stay on the repeated request.
  assert.equal(new URL(response.url).searchParams.get("jsa"), "abc");
  assert.match(evaluate.params.expression, /i\.js\?o=json&q=test.*&s=100/u);
  assert.equal(evaluate.params.awaitPromise, true);
  await lane.close();
});

test("a challenged feed is not repeated", async () => {
  const { lane, browsers } = laneWith({ feedStatus: 202 });
  const response = await lane.fetch(pageRequest({ refetch: { s: "100" } }));

  assert.equal(response.status, 202);
  assert.equal(
    browsers[0].sent.some(({ method }) => method === "Runtime.evaluate"),
    false,
  );
  await lane.close();
});

test("the lane only opens the search engine's own https pages", async () => {
  const { lane, browsers } = laneWith();

  for (const url of [
    "https://example.com/?q=test",
    "http://duckduckgo.com/?q=test",
    "https://duckduckgo.com.example.com/",
    "file:///etc/passwd",
  ]) {
    await assert.rejects(
      lane.fetch({ method: "GET", url, browser: { capture: "/i.js" } }),
      /does not open|not a browser request/u,
    );
  }

  await assert.rejects(
    lane.fetch({ method: "GET", url: "https://duckduckgo.com/" }),
    /not a browser request/u,
  );
  await assert.rejects(
    lane.fetch({ ...pageRequest(), method: "POST" }),
    /not a browser request/u,
  );
  assert.equal(browsers.length, 0);
});

test("a page that never produces the response times out and frees its tab", async () => {
  const { lane, browsers } = laneWith({ hang: true });

  await assert.rejects(lane.fetch(pageRequest(), { timeoutMs: 30 }), {
    name: "TimeoutError",
  });
  assert.equal(browsers[0].open.size, 0);

  const controller = new AbortController();
  const pending = lane.fetch(pageRequest(), {
    signal: controller.signal,
    timeoutMs: 5_000,
  });
  controller.abort(new Error("caller left"));
  await assert.rejects(pending, /caller left/u);
  assert.equal(browsers[0].open.size, 0);
  await lane.close();
});

test("at most two tabs load at once and waiting requests still finish", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { lane, browsers } = laneWith({ beforeFeed: () => gate });
  const requests = [1, 2, 3, 4, 5].map(() => lane.fetch(pageRequest()));

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(browsers.length, 1);
  assert.equal(browsers[0].open.size, 2);
  release();
  const responses = await Promise.all(requests);

  assert.deepEqual(
    responses.map(({ status }) => status),
    [200, 200, 200, 200, 200],
  );
  assert.equal(browsers[0].peakOpen, 2);
  assert.equal(browsers[0].open.size, 0);
  await lane.close();
});

test("a waiting request that is aborted gives up its place in the queue", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { lane, browsers } = laneWith({ beforeFeed: () => gate });
  const first = [lane.fetch(pageRequest()), lane.fetch(pageRequest())];
  const waiting = lane.fetch(pageRequest(), { timeoutMs: 20 });

  await assert.rejects(waiting, { name: "TimeoutError" });
  release();
  await Promise.all(first);
  const after = await lane.fetch(pageRequest());

  assert.equal(after.status, 200);
  assert.equal(browsers[0].peakOpen, 2);
  await lane.close();
});

test("a browser that exits is replaced on the next request", async () => {
  const { lane, browsers } = laneWith();

  await lane.fetch(pageRequest());
  browsers[0].crash();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const response = await lane.fetch(pageRequest());

  assert.equal(response.status, 200);
  assert.equal(browsers.length, 2);
  await lane.close();
});

test("a failed start is retried by the next request", async () => {
  let attempts = 0;
  const lane = new BrowserLane({
    config,
    launch: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("no display");
      return fakeBrowser();
    },
  });

  await assert.rejects(lane.fetch(pageRequest()), /no display/u);
  assert.equal((await lane.fetch(pageRequest())).status, 200);
  assert.equal(attempts, 2);
  await lane.close();
});

test("the browser stops after the idle period and restarts on demand", async () => {
  const { lane, browsers } = laneWith({}, { idleMs: 25 });

  await lane.fetch(pageRequest());
  assert.equal(browsers[0].closeCalls, 0);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(browsers[0].closeCalls, 1);
  await lane.fetch(pageRequest());
  assert.equal(browsers.length, 2);
  await lane.close();
});

test("DuckDuckGo Images asks the lane for the search page when it is available", (t) => {
  t.after(() => resetBrowserLaneAvailability());
  const query = {
    query: "berlin wall",
    page: 1,
    safeSearch: 0,
    language: "de-DE",
  };
  const session = duckduckgoImages.createSession();

  resetBrowserLaneAvailability(false);
  assert.throws(() => duckduckgoImages.buildRequest(query, { session }));

  resetBrowserLaneAvailability(true);
  const request = duckduckgoImages.buildRequest(query, { session });
  const url = new URL(request.url);

  assert.equal(url.origin + url.pathname, "https://duckduckgo.com/");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    q: "berlin wall",
    iax: "images",
    ia: "images",
    kl: "de-de",
    kp: "-2",
  });
  assert.equal(request.method, "GET");
  assert.equal(request.browser.capture, "/i.js");
  assert.equal(request.browser.refetch, undefined);
  assert.equal(request.cookies, undefined);
});

test("DuckDuckGo Images maps paging, safe search and the time filter for the lane", async (t) => {
  t.after(() => resetBrowserLaneAvailability());
  resetBrowserLaneAvailability(true);
  const request = duckBrowserRequest({
    query: "berlin marathon",
    page: 3,
    safeSearch: 2,
    timeRange: "week",
  });
  const url = new URL(request.url);

  assert.equal(url.searchParams.get("kp"), "1");
  assert.equal(url.searchParams.get("kl"), "wt-wt");
  assert.equal(url.searchParams.get("iaf"), "time:Week");
  assert.deepEqual(request.browser.refetch, { s: "200" });
  assert.equal(
    new URL(
      duckBrowserRequest({ query: "x", page: 1, safeSearch: 1 }).url,
    ).searchParams.get("kp"),
    "-1",
  );

  // No token request goes out when the lane loads the page itself.
  let calls = 0;
  await duckduckgoImages.prepare(
    { query: "x", page: 1, safeSearch: 1 },
    { session: duckduckgoImages.createSession() },
    async () => {
      calls += 1;
      throw new Error("unexpected request");
    },
  );
  assert.equal(calls, 0);
});

test("DuckDuckGo Videos and News load their search pages in the lane", async (t) => {
  t.after(() => resetBrowserLaneAvailability());
  resetBrowserLaneAvailability(true);
  const paged = { query: "berlin", page: 2, safeSearch: 1, timeRange: "week" };
  const first = { query: "berlin", page: 1, safeSearch: 2, language: "de-DE" };
  const refuse = async () => {
    throw new Error("unexpected request");
  };

  for (const [engine, tabParams, capture, refetch] of [
    [
      duckduckgoVideos,
      { iax: "videos", ia: "videos" },
      "/v.js",
      { s: "60", f: "publishedAfter:w,,," },
    ],
    [
      duckduckgoNews,
      { iar: "news", ia: "news" },
      "/news.js",
      { s: "30", df: "w" },
    ],
  ]) {
    const ctx = { session: engine.createSession() };
    // No token request: the page fetches its own.
    await engine.prepare(paged, ctx, refuse);
    const later = engine.buildRequest(paged, ctx);

    assert.deepEqual(Object.fromEntries(new URL(later.url).searchParams), {
      q: "berlin",
      ...tabParams,
      kl: "wt-wt",
      kp: "-1",
    });
    assert.equal(later.browser.capture, capture);
    assert.deepEqual(later.browser.refetch, refetch);
    assert.equal(later.cookies, undefined);

    const plain = engine.buildRequest(first, ctx);
    assert.equal(new URL(plain.url).searchParams.get("kl"), "de-de");
    assert.equal(new URL(plain.url).searchParams.get("kp"), "1");
    assert.equal(plain.browser.refetch, undefined);
  }

  // A stored video offset from the previous page wins over the default.
  const withOffset = duckduckgoVideos.buildRequest(
    { ...paged, timeRange: undefined, offsets: { duckduckgo: 73 } },
    { session: duckduckgoVideos.createSession() },
  );
  assert.deepEqual(withOffset.browser.refetch, { s: "73" });
});
