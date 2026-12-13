import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import {
  BrowserLane,
  browserLaneConfig,
  connectBrowser,
  isLaneUrl,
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
const feedUrl = "https://duckduckgo.com/i.js?o=json&q=test&vqd=4-1&jsa=abc";
const pageRequest = (overrides = {}) => ({
  method: "GET",
  url: "https://duckduckgo.com/?q=test&iax=images&ia=images",
  browser: { capture: "/i.js", ...overrides },
});
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Stands in for Chromium: answers protocol commands and, on navigation,
 * plays the network events the given script describes.
 */
function fakeBrowser(script = {}) {
  const sent = [];
  const listeners = new Map();
  const open = new Set();
  const stalled = [];
  let nextTarget = 0;
  let dead = false;
  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  const emit = (sessionId, method, params) => {
    for (const listener of listeners.get(sessionId) ?? [])
      listener({ sessionId, method, params });
  };
  const end = () => {
    dead = true;
    for (const reject of stalled) reject(new Error("browser exited"));
    resolveClosed();
  };
  const browser = {
    sent,
    open,
    emit,
    peakOpen: 0,
    closeCalls: 0,
    killCalls: 0,
    closed,
    crash: end,
    close() {
      browser.closeCalls += 1;
      end();
    },
    kill() {
      browser.killCalls += 1;
      end();
    },
    listen(sessionId, listener) {
      const set = listeners.get(sessionId) ?? new Set();
      set.add(listener);
      listeners.set(sessionId, set);
      return () => set.delete(listener);
    },
    async send(method, params = {}, sessionId) {
      if (dead) throw new Error("browser exited");
      sent.push({ method, params, sessionId });

      // A command the script stalls never answers until the browser ends.
      if (script.stall?.includes(method))
        return new Promise((_, reject) => stalled.push(reject));

      if (method === "Target.createTarget") {
        await script.beforeTarget?.();
        if (dead) throw new Error("browser exited");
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
        if (script.navigationError) return { errorText: "net::ERR_FAILED" };
        const document = script.document ?? { status: 200 };
        queueMicrotask(async () => {
          if (script.failNavigation) {
            emit(sessionId, "Network.loadingFailed", { requestId: "doc" });
            return;
          }
          emit(sessionId, "Network.responseReceived", {
            requestId: "doc",
            type: "Document",
            response: {
              url: document.url ?? params.url,
              status: document.status,
              headers: {},
            },
          });
          emit(sessionId, "Network.loadingFinished", {
            requestId: "doc",
            encodedDataLength: 2_000,
          });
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
              url: script.feedUrl ?? feedUrl,
              status: script.feedStatus ?? 200,
              headers: { "content-type": "application/json" },
            },
          });
          emit(sessionId, "Network.loadingFinished", {
            requestId: "feed",
            encodedDataLength: script.feedBytes ?? 9_000,
          });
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
        return script.refetchThrows
          ? { exceptionDetails: { text: "Uncaught" } }
          : {
              result: {
                value: JSON.stringify({ status: 200, body: '{"results":[]}' }),
              },
            };

      return {};
    },
  };
  return browser;
}

function laneWith(script, overrides = {}, laneOptions = {}) {
  const browsers = [];
  const lane = new BrowserLane({
    config: { ...config, ...overrides },
    launch: async () => {
      const browser = fakeBrowser(script);
      browsers.push(browser);
      return browser;
    },
    ...laneOptions,
  });
  return { lane, browsers };
}

const methods = (browser) => browser.sent.map(({ method }) => method);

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

test("only https URLs on the search site and its subdomains count as its own", () => {
  for (const url of [
    "https://duckduckgo.com/i.js?q=x",
    "https://external-content.duckduckgo.com/iu/?u=x",
    "https://links.duckduckgo.com/d.js",
  ])
    assert.equal(isLaneUrl(url), true, url);

  for (const url of [
    "http://duckduckgo.com/",
    "https://duckduckgo.com:8443/",
    "https://user:pass@duckduckgo.com/",
    "https://duckduckgo.com.example.org/",
    "https://notduckduckgo.com/",
    "https://example.org/?u=duckduckgo.com",
    "https://93.184.216.34/",
    "file:///etc/passwd",
    "data:text/html,x",
    "not a url",
    undefined,
  ])
    assert.equal(isLaneUrl(url), false, String(url));
});

test("the lane returns the response the page received and closes the tab", async () => {
  const { lane, browsers } = laneWith();
  const response = await lane.fetch(pageRequest());
  const [browser] = browsers;

  assert.equal(response.status, 200);
  assert.equal(response.body, feed);
  assert.equal(new URL(response.url).pathname, "/i.js");
  assert.equal(response.headers.get("content-type"), "application/json");
  // Requests are checked before the page is asked to load anything.
  assert.ok(
    methods(browser).indexOf("Fetch.enable") <
      methods(browser).indexOf("Page.navigate"),
  );
  assert.equal(browser.open.size, 0);
  // Nothing is evaluated in the page for a plain first page.
  assert.equal(methods(browser).includes("Runtime.evaluate"), false);
  await lane.close();
  assert.equal(browser.closeCalls, 1);
});

test("a tab only reaches the search site: other hosts and blocked hosts are refused", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { lane, browsers } = laneWith({ beforeFeed: () => gate });
  const pending = lane.fetch(
    pageRequest({ blockHosts: ["external-content.duckduckgo.com"] }),
  );
  await tick(10);
  const [browser] = browsers;
  const { sessionId } = browser.sent.find(
    ({ method }) => method === "Page.navigate",
  );
  const verdicts = {};

  for (const [requestId, url] of [
    ["ok-page", "https://duckduckgo.com/?q=test"],
    ["ok-sub", "https://links.duckduckgo.com/d.js?q=test"],
    ["thumb", "https://external-content.duckduckgo.com/iu/?u=x"],
    ["redirect", "https://en.wikipedia.org/wiki/Special:Search?search=x"],
    ["plain", "http://duckduckgo.com/"],
    ["port", "https://duckduckgo.com:8443/"],
    ["address", "https://169.254.169.254/latest/meta-data/"],
    ["lookalike", "https://duckduckgo.com.example.org/"],
  ])
    browser.emit(sessionId, "Fetch.requestPaused", {
      requestId,
      request: { url },
    });

  for (const { method, params } of browser.sent)
    if (method.startsWith("Fetch.") && params.requestId)
      verdicts[params.requestId] = method;

  assert.deepEqual(verdicts, {
    "ok-page": "Fetch.continueRequest",
    "ok-sub": "Fetch.continueRequest",
    thumb: "Fetch.failRequest",
    redirect: "Fetch.failRequest",
    plain: "Fetch.failRequest",
    port: "Fetch.failRequest",
    address: "Fetch.failRequest",
    lookalike: "Fetch.failRequest",
  });
  release();
  assert.equal((await pending).status, 200);
  await lane.close();
});

test("a page that ends up on another site or fails to load is an error, not a result", async () => {
  for (const [script, message] of [
    [
      { document: { status: 200, url: "https://example.org/landing" } },
      /left the search site/u,
    ],
    [
      { document: { status: 403, url: "https://example.org/denied" } },
      /left the search site/u,
    ],
    [{ failNavigation: true }, /request failed/u],
    [{ navigationError: true }, /could not load/u],
    [{ feedUrl: "https://duckduckgo.com:8443/i.js?q=test", hang: false }, null],
  ]) {
    const { lane, browsers } = laneWith(script);

    if (message) {
      await assert.rejects(lane.fetch(pageRequest()), message);
    } else {
      // A feed on another port is not the page's feed: nothing is captured.
      await assert.rejects(lane.fetch(pageRequest(), { timeoutMs: 30 }), {
        name: "TimeoutError",
      });
    }

    await tick(5);
    assert.equal(browsers[0].open.size, 0);
    await lane.close();
  }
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
  // The answer is read with a size limit while it streams.
  assert.match(evaluate.params.expression, /getReader\(\)/u);
  assert.equal(evaluate.params.awaitPromise, true);
  await lane.close();
});

test("a challenged feed is not repeated and a failed repeat is an error", async () => {
  const challenged = laneWith({ feedStatus: 202 });
  const response = await challenged.lane.fetch(
    pageRequest({ refetch: { s: "100" } }),
  );

  assert.equal(response.status, 202);
  assert.equal(
    methods(challenged.browsers[0]).includes("Runtime.evaluate"),
    false,
  );
  await challenged.lane.close();

  const failing = laneWith({ refetchThrows: true });
  await assert.rejects(
    failing.lane.fetch(pageRequest({ refetch: { s: "100" } })),
    /request failed/u,
  );
  await failing.lane.close();
});

test("an oversized feed is refused before its body is read", async () => {
  const { lane, browsers } = laneWith({ feedBytes: 3 * 1024 * 1024 });

  await assert.rejects(lane.fetch(pageRequest()), /too large/u);
  assert.equal(methods(browsers[0]).includes("Network.getResponseBody"), false);
  await lane.close();
});

test("the lane only opens the search engine's own https pages", async () => {
  const { lane, browsers } = laneWith();

  for (const url of [
    "https://example.com/?q=test",
    "http://duckduckgo.com/?q=test",
    "https://duckduckgo.com.example.com/",
    "https://links.duckduckgo.com/?q=test",
    "https://duckduckgo.com:444/?q=test",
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
  await tick(5);
  assert.equal(browsers[0].open.size, 0);

  const controller = new AbortController();
  const pending = lane.fetch(pageRequest(), {
    signal: controller.signal,
    timeoutMs: 5_000,
  });
  controller.abort(new Error("caller left"));
  await assert.rejects(pending, /caller left/u);
  await tick(5);
  assert.equal(browsers[0].open.size, 0);
  assert.equal(browsers[0].killCalls, 0);
  await lane.close();
});

test("at most two tabs load at once and waiting requests still finish", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { lane, browsers } = laneWith({ beforeFeed: () => gate });
  const requests = [1, 2, 3, 4, 5].map(() => lane.fetch(pageRequest()));

  await tick(20);
  assert.equal(browsers.length, 1);
  assert.equal(browsers[0].open.size, 2);
  release();
  const responses = await Promise.all(requests);

  assert.deepEqual(
    responses.map(({ status }) => status),
    [200, 200, 200, 200, 200],
  );
  assert.equal(browsers[0].peakOpen, 2);
  await tick(5);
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

test("a request cancelled while its tab is being created keeps its slot until the tab is gone", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { lane, browsers } = laneWith({ beforeTarget: () => gate });
  const cancelled = [
    lane.fetch(pageRequest(), { timeoutMs: 20 }),
    lane.fetch(pageRequest(), { timeoutMs: 20 }),
  ];
  const third = lane.fetch(pageRequest(), { timeoutMs: 2_000 });

  for (const request of cancelled)
    await assert.rejects(request, { name: "TimeoutError" });

  // Both slots are still taken by the two tabs that are being created.
  await tick(20);
  assert.equal(
    browsers[0].sent.filter(({ method }) => method === "Target.createTarget")
      .length,
    2,
  );
  release();
  assert.equal((await third).status, 200);
  await tick(5);

  assert.equal(browsers[0].peakOpen, 2);
  assert.equal(browsers[0].open.size, 0);
  // The cancelled requests never asked the page to load.
  assert.equal(
    browsers[0].sent.filter(({ method }) => method === "Page.navigate").length,
    1,
  );
  await lane.close();
});

test("a browser that stops answering is killed and replaced instead of holding the slots", async () => {
  const browsers = [];
  const lane = new BrowserLane({
    config,
    tabCleanupMs: 30,
    launch: async () => {
      // Only the first browser hangs when asked to attach to a tab.
      const browser = fakeBrowser(
        browsers.length === 0 ? { stall: ["Target.attachToTarget"] } : {},
      );
      browsers.push(browser);
      return browser;
    },
  });
  const stuck = [
    lane.fetch(pageRequest(), { timeoutMs: 20 }),
    lane.fetch(pageRequest(), { timeoutMs: 20 }),
  ];

  for (const request of stuck)
    await assert.rejects(request, { name: "TimeoutError" });

  const response = await lane.fetch(pageRequest(), { timeoutMs: 2_000 });

  assert.equal(response.status, 200);
  assert.ok(browsers[0].killCalls >= 1);
  assert.equal(browsers.length, 2);
  await lane.close();
});

test("requests waiting on a browser that exits fail at once and the next one gets a new browser", async () => {
  const { lane, browsers } = laneWith({ hang: true });
  const waiting = [
    lane.fetch(pageRequest(), { timeoutMs: 5_000 }),
    lane.fetch(pageRequest(), { timeoutMs: 5_000 }),
  ];
  const queued = lane.fetch(pageRequest(), { timeoutMs: 5_000 });
  const started = Date.now();

  await tick(10);
  browsers[0].crash();

  for (const request of waiting)
    await assert.rejects(request, /browser exited/u);

  // The queued request moves to the replacement, which hangs the same way.
  assert.ok(Date.now() - started < 1_000, "no wait for the full deadline");
  await tick(10);
  assert.equal(browsers.length, 2);
  browsers[1].crash();
  await assert.rejects(queued, /browser exited/u);
  await lane.close();
});

test("a browser that exits is replaced on the next request", async () => {
  const { lane, browsers } = laneWith();

  await lane.fetch(pageRequest());
  browsers[0].crash();
  await tick();
  const response = await lane.fetch(pageRequest());

  assert.equal(response.status, 200);
  assert.equal(browsers.length, 2);
  await lane.close();
});

test("a failed start is retried, once by the same request and again by the next", async () => {
  let attempts = 0;
  const lane = new BrowserLane({
    config,
    launch: async () => {
      attempts += 1;
      if (attempts <= 2) throw new Error("no display");
      return fakeBrowser();
    },
  });

  await assert.rejects(lane.fetch(pageRequest()), /no display/u);
  assert.equal(attempts, 2);
  assert.equal((await lane.fetch(pageRequest())).status, 200);
  assert.equal(attempts, 3);
  await lane.close();
});

test("the browser stops after the idle period and restarts on demand", async () => {
  const { lane, browsers } = laneWith({}, { idleMs: 25 });

  await lane.fetch(pageRequest());
  assert.equal(browsers[0].closeCalls, 0);
  await tick(80);
  assert.equal(browsers[0].closeCalls, 1);
  await lane.fetch(pageRequest());
  assert.equal(browsers.length, 2);
  await lane.close();
});

// A child process that speaks the protocol pipe the way the browser does:
// descriptor 3 carries commands to it, descriptor 4 its answers.
function pipeChild(source) {
  return spawn(process.execPath, ["-e", source], {
    stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"],
  });
}

test("protocol messages survive characters split across chunks", async () => {
  const child = pipeChild(`
    const fs = require("node:fs");
    const reply = (id, result) => Buffer.from(JSON.stringify({ id, result }) + "\\0");
    let seen = "";
    fs.createReadStream(null, { fd: 3 }).on("data", (chunk) => {
      seen += chunk;
      for (;;) {
        const end = seen.indexOf("\\0");
        if (end < 0) break;
        const message = JSON.parse(seen.slice(0, end));
        seen = seen.slice(end + 1);
        if (message.method === "Browser.close") process.exit(0);
        const bytes = reply(message.id, { text: "Zürich 東京 🙂" });
        // One byte at a time: every multi-byte character is split.
        let offset = 0;
        const step = () => {
          if (offset >= bytes.length) return;
          fs.writeSync(4, bytes.subarray(offset, offset + 1));
          offset += 1;
          setImmediate(step);
        };
        step();
      }
    });
  `);
  let discarded = 0;
  const browser = await connectBrowser(child, () => {
    discarded += 1;
  });

  assert.deepEqual(await browser.send("Echo.text"), { text: "Zürich 東京 🙂" });
  browser.close();
  await browser.closed;
  assert.ok(discarded >= 1);
  await assert.rejects(browser.send("Echo.text"), /browser exited/u);
});

test("a browser that floods the pipe without ending a message is killed", async () => {
  const child = pipeChild(`
    const fs = require("node:fs");
    let seen = "";
    let first = true;
    fs.createReadStream(null, { fd: 3 }).on("data", (chunk) => {
      seen += chunk;
      const end = seen.indexOf("\\0");
      if (end < 0) return;
      const message = JSON.parse(seen.slice(0, end));
      seen = seen.slice(end + 1);
      if (first) {
        first = false;
        fs.writeSync(4, JSON.stringify({ id: message.id, result: {} }) + "\\0");
        return;
      }
      const block = Buffer.alloc(1024 * 1024, 0x61);
      const flood = () => {
        try { fs.writeSync(4, block); } catch { return; }
        setImmediate(flood);
      };
      flood();
    });
  `);
  const browser = await connectBrowser(child, () => {});

  await assert.rejects(
    browser.send("Network.getResponseBody"),
    /browser exited/u,
  );
  await browser.closed;
  assert.equal(child.signalCode, "SIGKILL");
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
