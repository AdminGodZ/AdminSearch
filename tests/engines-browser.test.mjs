import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import test from "node:test";
import { promisify } from "node:util";
import {
  BrowserLane,
  browserLaneConfig,
  connectBrowser,
  isLaneUrl,
  resetBrowserLaneAvailability,
  resolverRules,
  sitesOverIpv6,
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
const base64 = (data) => Buffer.from(data).toString("base64");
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
  const closeListeners = new Set();
  const intercepted = new Set();
  const streamed = new Set();
  let nextTarget = 0;
  let dead = false;
  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });
  const emit = (sessionId, method, params) => {
    // Paused requests only exist for a tab that asked to intercept them.
    if (method.startsWith("Fetch.") && !intercepted.has(sessionId)) return;
    for (const listener of listeners.get(sessionId) ?? [])
      listener({ sessionId, method, params });
  };
  const end = () => {
    if (dead) return;
    dead = true;
    for (const reject of stalled) reject(new Error("browser exited"));
    for (const listener of [...closeListeners]) listener();
    closeListeners.clear();
    // As with a real process, the exit is seen a little later.
    setTimeout(resolveClosed, 5);
  };
  /** Main documents one after the other, as a check page loads the next. */
  const playDocuments = async (sessionId, documents) => {
    for (const [index, document] of documents.entries()) {
      await tick(document.afterMs ?? 1);
      const requestId = `doc${index}`;
      emit(sessionId, "Network.responseReceived", {
        requestId,
        type: document.type ?? "Document",
        frameId: document.frameId ?? sessionId.replace("s-", ""),
        response: {
          url: document.url ?? "https://www.google.com/search?q=test",
          status: document.status ?? 200,
          headers: {},
        },
      });
      for (const piece of document.pieces ?? []) {
        await tick(document.pieceMs ?? 1);
        // The browser only hands pieces over once it was asked to.
        emit(sessionId, "Network.dataReceived", {
          requestId,
          dataLength: piece.length,
          data: streamed.has(requestId) ? base64(piece) : undefined,
        });
        if (streamed.has(requestId)) continue;
        document.buffered = Buffer.concat([
          document.buffered ?? Buffer.alloc(0),
          Buffer.from(piece),
        ]);
      }
      if (document.endless) return;
      emit(sessionId, "Network.loadingFinished", {
        requestId,
        encodedDataLength: 2_000,
      });
    }
  };
  const browser = {
    sent,
    open,
    emit,
    peakOpen: 0,
    closeCalls: 0,
    killCalls: 0,
    closeListeners,
    closed,
    onClose(listener) {
      if (dead) {
        listener();
        return () => {};
      }
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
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
        if (script.closeFails) throw new Error("No target with given id");
        open.delete(params.targetId);
        return {};
      }

      if (method === "Fetch.enable") intercepted.add(sessionId);

      if (method === "Page.navigate") {
        if (script.navigationError) return { errorText: "net::ERR_FAILED" };
        if (script.documents) {
          queueMicrotask(() => playDocuments(sessionId, script.documents));
          return {};
        }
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
          emit(sessionId, "Network.dataReceived", {
            requestId: "feed",
            dataLength: script.feedDecoded ?? 20_000,
          });
          if (script.feedDecoded > 4 * 1024 * 1024) return;
          emit(sessionId, "Network.loadingFinished", {
            requestId: "feed",
            encodedDataLength: script.feedBytes ?? 9_000,
          });
        });
        return {};
      }

      if (method === "Network.streamResourceContent" && script.streams) {
        streamed.add(params.requestId);
        const { buffered } =
          script.documents[Number(params.requestId.slice(3))];
        return { bufferedData: base64(buffered ?? "") };
      }

      if (method === "Network.getResponseBody" && script.documents) {
        const { body } = script.documents[Number(params.requestId.slice(3))];
        if (body === undefined)
          throw new Error("No resource with given identifier found");
        return { body, base64Encoded: false };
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
    600_000,
  );
  // Longer than a timer can wait: it would fire at once and end the browser
  // after every request.
  assert.equal(
    browserLaneConfig({
      ENGINE_BROWSER_PATH: "/x",
      ENGINE_BROWSER_IDLE_MS: "9999999999",
    }).idleMs,
    2 ** 31 - 1,
  );
});

test("only https URLs on the hosts a search site loads from count as its own", () => {
  for (const url of [
    "https://duckduckgo.com/i.js?q=x",
    "https://external-content.duckduckgo.com/iu/?u=x",
    "https://links.duckduckgo.com/d.js",
  ])
    assert.equal(isLaneUrl(url, "duckduckgo.com"), true, url);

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
    assert.equal(isLaneUrl(url, "duckduckgo.com"), false, String(url));

  for (const [url, expected] of [
    ["https://www.google.com/search?q=x", true],
    ["https://www.gstatic.com/a.js", true],
    ["https://google.com/", false],
    ["https://accounts.google.com/", false],
    ["https://encrypted-tbn0.gstatic.com/images?q=x", false],
    ["https://www.google.com.example.org/", false],
    ["https://duckduckgo.com/", false],
  ])
    assert.equal(isLaneUrl(url, "www.google.com"), expected, url);

  assert.equal(isLaneUrl("https://example.org/", "example.org"), false);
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
  const intercepting = methods(browser).indexOf("Fetch.enable");
  assert.ok(intercepting >= 0, "the tab intercepts its requests");
  assert.ok(intercepting < methods(browser).indexOf("Page.navigate"));
  assert.deepEqual(browser.sent[intercepting].params, {
    patterns: [{ urlPattern: "*" }],
  });
  // The browser keeps no more of a response than the lane accepts.
  assert.deepEqual(
    browser.sent.find(({ method }) => method === "Network.enable").params,
    {
      maxResourceBufferSize: 4 * 1024 * 1024,
      maxTotalBufferSize: 32 * 1024 * 1024,
    },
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
    [{ failNavigation: true }, /could not load/u],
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

test("Google is only looked up over IPv6 where that works", async () => {
  const without = resolverRules(await sitesOverIpv6(async () => false));
  assert.match(without, /^MAP \* ~NOTFOUND, /u);
  assert.match(without, /EXCLUDE www\.google\.com(,|$)/u);

  const asked = [];
  const sites = await sitesOverIpv6(async (host) => {
    asked.push(host);
    return true;
  });
  const rules = resolverRules(sites);
  assert.deepEqual(asked, ["ipv6.google.com"]);
  assert.match(rules, /^MAP www\.google\.com ipv6\.google\.com, MAP \* /u);
  // An exclusion would win over the rule before it.
  assert.doesNotMatch(rules, /EXCLUDE www\.google\.com/u);

  for (const host of ["duckduckgo.com", "*.duckduckgo.com", "www.gstatic.com"])
    assert.ok(rules.includes(`EXCLUDE ${host}`), host);
});

test("a browser that relies on IPv6 is replaced when its site cannot be reached", async () => {
  for (const [needsIpv6, script, replaced] of [
    [true, { navigationError: true }, true],
    [true, { failNavigation: true }, true],
    [false, { navigationError: true }, false],
    [true, { document: { status: 200, url: "https://example.org/" } }, false],
  ]) {
    const { lane, browsers } = laneWith(script);
    lane.warmUp();
    await tick();
    browsers[0].needsIpv6 = needsIpv6;
    await assert.rejects(lane.fetch(pageRequest()));
    await tick(5);
    assert.equal(browsers[0].killCalls, replaced ? 1 : 0);
    assert.equal(lane.state, replaced ? "stopped" : "new");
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

const googleRequest = {
  method: "GET",
  url: "https://www.google.com/search?q=test",
  browser: { document: 'id="cnt"' },
};
const realPage = '<div id="cnt">results</div>';

test("the page behind an automatic check is returned, not the check", async () => {
  for (const check of [
    { body: "<script>check()</script>" },
    // The browser may have dropped the body of the page it left.
    { body: undefined },
  ]) {
    const { lane, browsers } = laneWith({
      documents: [
        check,
        // A frame inside the page is not the page.
        { body: "<p>frame</p>", frameId: "inner" },
        { body: realPage, afterMs: 20 },
      ],
    });
    const response = await lane.fetch(googleRequest);
    assert.equal(response.status, 200);
    assert.equal(response.body, realPage);
    await tick(5);
    // Only the tab that is kept ready for the next search is left.
    assert.equal(browsers[0].open.size, 1);
    await lane.close();
  }
});

test("a page that answers at once is not waited on any longer", async () => {
  const { lane } = laneWith({ documents: [{ body: realPage }] });
  const started = Date.now();
  assert.equal((await lane.fetch(googleRequest)).body, realPage);
  assert.ok(Date.now() - started < 1_000);
  await lane.close();
});

test("a page is read while it arrives, up to the text that ends its results", async () => {
  const until = 'id="footcnt"';
  const page = `${realPage}<p>Zürich · 2 €</p><footer id="footcnt">scripts`;
  const bytes = Buffer.from(page);
  const cut = (...at) =>
    [0, ...at].map((from, index) => bytes.subarray(from, at[index]));

  for (const [document, expected] of [
    // It never finishes loading, and is not waited for.
    [
      { pieces: cut(10, 60), endless: true },
      page.slice(0, page.indexOf(until)),
    ],
    // Pieces that split a letter and the text that ends the page.
    [
      {
        pieces: cut(bytes.indexOf("ü") + 1, bytes.indexOf(until) + 5),
        endless: true,
      },
      page.slice(0, page.indexOf(until)),
    ],
    // What came before the lane asked is not lost.
    [
      { buffered: bytes.subarray(0, 40), pieces: [bytes.subarray(40)] },
      page.slice(0, page.indexOf(until)),
    ],
    [{ pieces: [Buffer.from(realPage)] }, realPage],
  ]) {
    const { lane, browsers } = laneWith({
      streams: true,
      documents: [
        { body: undefined, pieces: [Buffer.from("check")] },
        document,
      ],
    });
    const response = await lane.fetch({
      ...googleRequest,
      browser: { ...googleRequest.browser, until },
    });
    assert.equal(response.body, expected);
    assert.ok(!methods(browsers[0]).includes("Network.getResponseBody"));
    await lane.close();
  }
});

test("a page that announces data is read on for a moment", async () => {
  const until = 'id="footcnt"';
  const further = [
    { marker: 'id="other"', until: "nothing" },
    { marker: 'id="card"', until: "data=" },
  ];
  const results = `${realPage}<p id="card"></p><footer `;
  const load = async (pieces, script = {}) => {
    const { lane } = laneWith({
      streams: true,
      documents: [
        { pieces: pieces.map((piece) => Buffer.from(piece)), ...script },
      ],
    });
    const started = Date.now();
    const { body } = await lane.fetch({
      ...googleRequest,
      browser: { ...googleRequest.browser, until, further },
    });
    const ms = Date.now() - started;
    await lane.close();
    return { body, ms };
  };
  const end = 'id="footcnt">';

  // It arrives after the results, in pieces, and so does what belongs to it.
  const found = await load([results + end, "hours;da", "ta=x", "y"], {
    endless: true,
    pieceMs: 5,
  });
  assert.equal(found.body, `${results}${end}hours;data=xy`);
  assert.ok(found.ms < 400, `${found.ms} ms`);

  // Without it what has arrived is enough, whether the page ends or goes on.
  const ended = await load([results + end, "x"], { pieceMs: 5 });
  assert.equal(ended.body, `${results}${end}x`);
  assert.ok(ended.ms < 400, `${ended.ms} ms`);
  const endless = await load([results + end], { endless: true });
  assert.equal(endless.body, results + end);
  assert.ok(endless.ms >= 450 && endless.ms < 1_500, `${endless.ms} ms`);

  // Other pages are not read on.
  const other = await load([`${realPage}<footer ${end}`], { endless: true });
  assert.equal(other.body, `${realPage}<footer `);
  assert.ok(other.ms < 400, `${other.ms} ms`);
});

const marker = 'id="answer"';
const laterUrl = "https://www.google.com/async/later?q=test";
const followed = {
  ...googleRequest,
  browser: {
    ...googleRequest.browser,
    until: 'id="footcnt"',
    more: {
      rest: marker,
      later: { marker: "data-later", path: "/async/later" },
    },
  },
};
/** A page that goes on for a while after its results. */
const longPage = (pieces = ["one ", "two ", "three"]) => ({
  documents: [
    {
      pieces: [
        Buffer.from(`${realPage}<p ${marker}>zero</p><footer id="footcnt">`),
        ...pieces.map((piece) => Buffer.from(piece)),
      ],
      pieceMs: 5,
    },
  ],
  streams: true,
});
/** A page that asks for the rest itself. */
const askingPage = (later = {}) => ({
  documents: [
    { body: `${realPage}<p data-later>`, pieces: [] },
    { type: "XHR", url: laterUrl, afterMs: 5, pieceMs: 5, ...later },
  ],
});
askingPage.streaming = (later) => {
  const script = askingPage(later);
  script.documents[0].pieces = [Buffer.from(script.documents[0].body)];
  return { ...script, streams: true };
};
const readText = async (stream) => (await Array.fromAsync(stream)).join("");

test("a page is read on after its results were returned", async () => {
  const { lane, browsers } = laneWith(longPage());
  const response = await lane.fetch(followed);
  const [browser] = browsers;
  assert.equal(response.body, `${realPage}<p ${marker}>zero</p><footer `);
  assert.deepEqual([...browser.open], ["t1"], "the tab is still needed");

  assert.equal(await readText(response.more), 'id="footcnt">one two three');
  await tick(5);
  assert.deepEqual([...browser.open], ["t2"], "one is ready for the next");
  await lane.close();
});

test("what a page asks for itself is read while it arrives", async () => {
  const { lane, browsers } = laneWith(
    askingPage.streaming({ pieces: [Buffer.from("a"), Buffer.from("b")] }),
  );
  const { body, more } = await lane.fetch(followed);
  assert.equal(body, `${realPage}<p data-later>`);
  const pieces = await Array.fromAsync(more);
  assert.equal(pieces.join(""), "ab");
  assert.ok(pieces.length > 1);
  await tick(5);
  assert.deepEqual([...browsers[0].open], ["t2"]);
  await lane.close();
});

test("a browser that hands over nothing early returns it at the end", async () => {
  const { lane } = laneWith(askingPage({ body: "all at once" }));
  const { more } = await lane.fetch(followed);
  assert.equal(await readText(more), "all at once");
  await lane.close();

  // The page itself was complete already then.
  const body = `${realPage}<p ${marker}>zero</p><footer id="footcnt">rest`;
  const whole = laneWith({ documents: [{ body }] });
  const response = await whole.lane.fetch(followed);
  assert.equal(response.body, body);
  assert.equal(response.more, undefined);
  await whole.lane.close();
});

test("without anything to wait for the tab is closed at once", async () => {
  for (const [request, script] of [
    [followed, { streams: true, documents: [{ pieces: [realPage] }] }],
    [googleRequest, askingPage.streaming()],
    [
      followed,
      { documents: [{ status: 429, body: `<p ${marker} data-later>` }] },
    ],
  ]) {
    const { lane, browsers } = laneWith(script);
    const response = await lane.fetch(request);
    assert.equal(response.more, undefined);
    await tick(5);
    assert.deepEqual([...browsers[0].open], ["t2"]);
    await lane.close();
  }
});

test("nobody who reads on keeps a tab open, and neither does a failure", async () => {
  const left = laneWith(longPage(Array(200).fill("x")));
  const { more } = await left.lane.fetch(followed);
  await more.cancel();
  await tick(5);
  assert.deepEqual([...left.browsers[0].open], ["t2"]);
  await left.lane.close();

  for (const [later, message] of [
    [{ status: 500, pieces: [] }, /HTTP 500/u],
    [{ status: 429, pieces: [] }, /HTTP 429/u],
  ]) {
    const { lane, browsers } = laneWith(askingPage.streaming(later));
    const response = await lane.fetch(followed);
    assert.equal(response.status, 200, "the results are not affected");
    await assert.rejects(readText(response.more), message);
    await tick(5);
    assert.deepEqual([...browsers[0].open], ["t2"]);
    await lane.close();
  }

  const crashing = laneWith(longPage(Array(200).fill("x")));
  const response = await crashing.lane.fetch(followed);
  crashing.browsers[0].crash();
  await assert.rejects(readText(response.more), /browser exited/u);
  await crashing.lane.close();
});

test("a page that never asks for the rest is given up", async (t) => {
  const { lane, browsers } = laneWith({
    streams: true,
    documents: [{ pieces: [`${realPage}<p data-later>`] }],
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pass = async (ms) => {
    t.mock.timers.tick(ms);
    for (let turn = 0; turn < 20; turn += 1)
      await new Promise((resolve) => setImmediate(resolve));
  };
  let response;
  lane.fetch(followed).then((value) => {
    response = value;
  });
  for (let turn = 0; turn < 20 && !response; turn += 1) await pass(1);
  let failure;
  readText(response.more).catch((error) => {
    failure = error;
  });
  await pass(4_900);
  assert.equal(failure, undefined);
  assert.ok(browsers[0].open.has("t1"));
  await pass(200);
  assert.match(failure.message, /did not ask/u);
  assert.ok(!browsers[0].open.has("t1"));
  t.mock.timers.reset();
  await lane.close();
});

test("tabs that are read on do not keep searches waiting, and stay few", async () => {
  const { lane, browsers } = laneWith(longPage(Array(400).fill("x")));
  const responses = [];
  // More than the lane loads at a time.
  for (let search = 0; search < 5; search += 1)
    responses.push(await lane.fetch(followed));
  await tick(5);
  assert.deepEqual([...browsers[0].open], ["t3", "t4", "t5"]);

  // The oldest ones were given up for the new ones.
  for (const { more } of responses.slice(0, 2))
    await assert.rejects(readText(more), { name: "AbortError" });
  for (const { more } of responses.slice(2)) {
    const reader = more.getReader();
    assert.ok((await reader.read()).value);
    await reader.cancel();
  }
  await tick(5);
  assert.deepEqual([...browsers[0].open], ["t6"]);
  await lane.close();
});

test("a tab is kept ready for the next search, and never more than one", async () => {
  const { lane, browsers } = laneWith({ documents: [{ body: realPage }] });
  lane.warmUp();
  await tick(5);
  const [browser] = browsers;
  assert.deepEqual([...browser.open], ["t1"]);

  assert.equal(lane.state, "new");

  await lane.fetch(googleRequest);
  await tick(5);
  assert.equal(lane.state, "ready");
  assert.deepEqual([...browser.open], ["t2"]);

  // Two at once: one takes the ready tab, the other opens its own.
  await Promise.all([lane.fetch(googleRequest), lane.fetch(googleRequest)]);
  await tick(5);
  assert.deepEqual([...browser.open], ["t4"]);
  assert.equal(browser.peakOpen, 2);
  await lane.close();
});

test("a ready tab that could not be opened costs the next search nothing", async () => {
  let failures = 1;
  const { lane, browsers } = laneWith({
    documents: [{ body: realPage }],
    beforeTarget: async () => {
      if (failures-- > 0) throw new Error("no memory");
    },
  });
  lane.warmUp();
  await tick(5);
  assert.equal(browsers[0].open.size, 0);
  assert.equal((await lane.fetch(googleRequest)).body, realPage);
  await lane.close();
});

test("a CAPTCHA page reaches the engine, whatever it contains", async () => {
  const sorry = "https://www.google.com/sorry/index?continue=x";
  const { lane } = laneWith({
    documents: [
      { body: "<script>check()</script>" },
      { status: 429, url: sorry, body: "unusual traffic" },
    ],
  });
  const response = await lane.fetch(googleRequest);
  assert.equal(response.status, 429);
  assert.equal(response.url, sorry);
  await lane.close();
});

test("each site's tab loads from that site's hosts only", async () => {
  const { lane, browsers } = laneWith({
    documents: [{ body: realPage, afterMs: 40 }],
  });
  const pending = lane.fetch(googleRequest);
  await tick(10);
  const [browser] = browsers;
  const { sessionId } = browser.sent.find(
    ({ method }) => method === "Page.navigate",
  );

  for (const [requestId, url] of [
    ["page", "https://www.google.com/xjs/_/js/k"],
    ["script", "https://www.gstatic.com/og/_/js/k"],
    ["thumb", "https://encrypted-tbn0.gstatic.com/images?q=x"],
    ["ad", "https://www.googleadservices.com/pagead/aclk"],
    ["other", "https://duckduckgo.com/"],
  ])
    browser.emit(sessionId, "Fetch.requestPaused", {
      requestId,
      request: { url },
    });

  assert.deepEqual(
    browser.sent
      .filter(({ params }) => params.requestId && params.request === undefined)
      .filter(({ method }) => method.startsWith("Fetch."))
      .map(({ method, params }) => [params.requestId, method]),
    [
      ["page", "Fetch.continueRequest"],
      ["script", "Fetch.continueRequest"],
      ["thumb", "Fetch.failRequest"],
      ["ad", "Fetch.failRequest"],
      ["other", "Fetch.failRequest"],
    ],
  );
  await pending;
  await lane.close();
});

test("a browser can be started ahead of the first request", async () => {
  const { lane, browsers } = laneWith({}, { idleMs: 40 });
  assert.equal(lane.state, "stopped");
  lane.warmUp();
  assert.equal(lane.state, "starting");
  lane.warmUp();
  await tick(5);
  assert.equal(lane.state, "new");
  assert.equal(browsers.length, 1);
  await lane.fetch(pageRequest());
  assert.equal(browsers.length, 1);
  // Unused, it exits like after a request.
  await tick(80);
  assert.equal(browsers[0].closeCalls, 1);
  assert.equal(lane.state, "stopped");
  lane.warmUp();
  await tick(80);
  assert.equal(browsers[1].closeCalls, 1);

  const failing = new BrowserLane({
    config,
    launch: async () => {
      throw new Error("no display");
    },
  });
  failing.warmUp();
  await tick(5);
  assert.equal(failing.state, "stopped");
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
  // A redirect is refused: the answer comes from the address that was asked.
  assert.match(evaluate.params.expression, /redirect: "error"/u);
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

test("a small compressed feed that unpacks into a large one is refused", async () => {
  // Counted while it arrives, so the body is never asked for.
  const arriving = laneWith({ feedBytes: 9_000, feedDecoded: 5 * 1024 * 1024 });

  await assert.rejects(arriving.lane.fetch(pageRequest()), /too large/u);
  assert.equal(
    methods(arriving.browsers[0]).includes("Network.getResponseBody"),
    false,
  );
  await arriving.lane.close();

  // A body that is too long anyway is an error, never a cut-off result.
  const returned = laneWith({ feedBody: "x".repeat(4 * 1024 * 1024 + 1) });

  await assert.rejects(returned.lane.fetch(pageRequest()), /too large/u);
  await returned.lane.close();
});

test("finished requests leave nothing behind on the browser", async () => {
  let hold = false;
  const { lane, browsers } = laneWith({
    beforeFeed: () => (hold ? new Promise(() => {}) : undefined),
  });

  for (let index = 0; index < 5; index += 1) await lane.fetch(pageRequest());

  // One that gives up half way counts as finished too.
  hold = true;
  await assert.rejects(lane.fetch(pageRequest(), { timeoutMs: 20 }), {
    name: "TimeoutError",
  });
  await tick(5);
  // Only the lane itself still watches for the browser to end.
  assert.equal(browsers[0].closeListeners.size, 1);
  await lane.close();
});

test("a browser that cannot confirm a tab is closed is ended and replaced", async () => {
  const browsers = [];
  const lane = new BrowserLane({
    config,
    launch: async () => {
      const browser = fakeBrowser(
        browsers.length === 0 ? { closeFails: true } : {},
      );
      browsers.push(browser);
      return browser;
    },
  });

  // The request itself is answered; its tab is what cannot be confirmed.
  assert.equal((await lane.fetch(pageRequest())).status, 200);
  await tick(5);
  assert.equal(browsers[0].killCalls, 1);
  assert.equal((await lane.fetch(pageRequest())).status, 200);
  assert.equal(browsers.length, 2);
  assert.equal(browsers[1].open.size, 0);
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
  // Already waiting for a slot when the browser is given up on: they must
  // not be handed the browser that is being killed.
  const queued = [
    lane.fetch(pageRequest(), { timeoutMs: 2_000 }),
    lane.fetch(pageRequest(), { timeoutMs: 2_000 }),
  ];

  for (const request of stuck)
    await assert.rejects(request, { name: "TimeoutError" });

  const responses = await Promise.all(queued);

  assert.deepEqual(
    responses.map(({ status }) => status),
    [200, 200],
  );
  assert.ok(browsers[0].killCalls >= 1);
  assert.equal(browsers.length, 2);
  assert.equal(
    browsers[0].sent.filter(({ method }) => method === "Page.navigate").length,
    0,
  );
  await lane.close();
});

test("a slow site ends its own tab, not the browser another request is using", async () => {
  // Both commands are answered by the site's speed, not by the browser's.
  for (const [method, overrides] of [
    ["Page.navigate", {}],
    ["Runtime.evaluate", { refetch: { s: "100" } }],
  ]) {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const script = { stall: [method] };
    const { lane, browsers } = laneWith(script, {}, { tabCleanupMs: 30 });
    const slow = lane.fetch(pageRequest(overrides), { timeoutMs: 40 });

    while (!browsers[0]?.sent.some((command) => command.method === method))
      await tick(1);
    script.stall = [];
    script.beforeFeed = () => gate;
    const healthy = lane.fetch(pageRequest(), { timeoutMs: 2_000 });

    await assert.rejects(slow, { name: "TimeoutError" }, method);
    // Well past the time a tab gets to confirm it is gone.
    await tick(80);
    assert.equal(browsers[0].killCalls, 0, method);
    assert.equal(browsers[0].open.size, 1, method);
    release();
    assert.equal((await healthy).status, 200, method);
    await lane.close();
  }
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

test("a failed start fails the requests that waited for it and the next request tries again", async () => {
  // Whether the start fails at once or a moment later makes no difference.
  for (const failLater of [false, true]) {
    let attempts = 0;
    const lane = new BrowserLane({
      config,
      launch: async () => {
        attempts += 1;
        if (attempts === 1) {
          if (failLater) await tick(5);
          throw new Error("no display");
        }
        return fakeBrowser();
      },
    });
    const first = [1, 2, 3].map(() => lane.fetch(pageRequest()));

    for (const request of first) await assert.rejects(request, /no display/u);

    assert.equal(attempts, 1);
    assert.equal((await lane.fetch(pageRequest())).status, 200);
    assert.equal(attempts, 2);
    await lane.close();
  }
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

/**
 * Stands in for the browser process on the protocol pipe: the test decides
 * exactly which bytes arrive in which chunk.
 */
function pipeChild() {
  const child = new EventEmitter();
  const fromBrowser = new Readable({ read() {} });
  const commands = [];
  let text = "";
  const toBrowser = new Writable({
    write(chunk, _encoding, done) {
      text += chunk;
      for (;;) {
        const end = text.indexOf("\0");
        if (end < 0) break;
        const command = JSON.parse(text.slice(0, end));
        text = text.slice(end + 1);
        commands.push(command);
        child.emit("command", command);
      }
      done();
    },
  });
  child.stdio = [null, null, null, toBrowser, fromBrowser];
  child.exitCode = null;
  child.signalCode = null;
  child.killed = [];
  child.kill = (signal) => {
    child.killed.push(signal);
    if (child.signalCode === null) {
      child.signalCode = signal;
      setImmediate(() => child.emit("exit", null, signal));
    }
    return true;
  };
  child.commands = commands;
  // Each chunk arrives as its own read, one turn of the loop apart.
  child.deliver = async (chunks) => {
    for (const chunk of chunks) {
      fromBrowser.push(chunk);
      await tick();
    }
  };
  child.answer = (id, result) =>
    Buffer.from(`${JSON.stringify({ id, result })}\0`);
  // The version request that proves the pipe works is answered at once.
  child.once("command", ({ id }) => fromBrowser.push(child.answer(id, {})));
  return child;
}

test("protocol messages survive characters split across chunks", async () => {
  const child = pipeChild();
  let discarded = 0;
  const browser = await connectBrowser(child, () => {
    discarded += 1;
  });
  const pending = browser.send("Echo.text");
  const bytes = child.answer(child.commands.at(-1).id, {
    text: "Zürich 東京 🙂",
  });

  // One byte per chunk: every multi-byte character is split.
  await child.deliver([...bytes].map((byte) => Buffer.from([byte])));
  assert.deepEqual(await pending, { text: "Zürich 東京 🙂" });

  let ended = 0;
  browser.onClose(() => {
    ended += 1;
  });
  browser.kill();
  // Known at once, before the process is gone.
  assert.equal(ended, 1);
  await browser.closed;
  assert.ok(discarded >= 1);
  await assert.rejects(browser.send("Echo.text"), /browser exited/u);
});

test("a closed tab fails the commands it never answered", async () => {
  const child = pipeChild();
  const browser = await connectBrowser(child, () => {});
  const orphan = browser.send("Runtime.evaluate", {}, "closed-tab");
  const other = browser.send("Runtime.evaluate", {}, "open-tab");
  const { id } = child.commands.at(-1);
  const refused = assert.rejects(orphan, /tab closed/u);

  await child.deliver([
    Buffer.from(
      `${JSON.stringify({ method: "Target.detachedFromTarget", params: { sessionId: "closed-tab" } })}\0`,
    ),
    child.answer(id, { ok: true }),
  ]);
  await refused;
  assert.deepEqual(await other, { ok: true });
  browser.kill();
  await browser.closed;
});

test("a start without free file descriptors is an error, not a crash", async () => {
  // Node then creates no pipes at all and still emits the error afterwards.
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => false;
  const started = connectBrowser(child, () => {});

  await assert.rejects(started, /did not start/u);
  child.emit("error", new Error("spawn EMFILE"));
});

test("a process that exits while the display starts leaves no display or profile", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "adminsearch-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const xvfb = join(root, "xvfb");
  const pidFile = join(root, "pid");
  // A display that never reports its number.
  writeFileSync(xvfb, `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 20\n`);
  chmodSync(xvfb, 0o755);
  const script = `
    import { existsSync } from "node:fs";
    Object.defineProperty(process, "platform", { value: "linux" });
    delete process.env.DISPLAY;
    const { BrowserLane } = await import(${JSON.stringify(new URL("../src/server/engines/browser.ts", import.meta.url).href)});
    const lane = new BrowserLane({ config: { executable: "/nonexistent", xvfb: ${JSON.stringify(xvfb)}, noSandbox: true, idleMs: 1000, extraArgs: [] } });
    lane.fetch({ method: "GET", url: "https://duckduckgo.com/?q=x", browser: { capture: "/i.js" } }).catch(() => {});
    setInterval(() => { if (existsSync(${JSON.stringify(pidFile)})) process.exit(0); }, 10);
  `;

  await promisify(execFile)(
    process.execPath,
    ["--input-type=module", "--eval", script],
    { env: { ...process.env, TMPDIR: root }, timeout: 10_000 },
  );
  const pid = Number(readFileSync(pidFile, "utf8"));
  const alive = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  t.after(() => alive() && process.kill(pid, "SIGKILL"));

  for (let wait = 0; alive() && wait < 300; wait += 1) await tick(10);
  assert.equal(alive(), false, "the display is gone");
  assert.deepEqual(
    readdirSync(root).filter((name) => name.startsWith("adminsearch-browser-")),
    [],
  );
});

test("a browser that floods the pipe is killed, whether or not the message ends", async () => {
  const megabyte = Buffer.alloc(1024 * 1024, 0x61);

  for (const complete of [false, true]) {
    const child = pipeChild();
    const browser = await connectBrowser(child, () => {});
    const pending = browser.send("Network.getResponseBody");
    const id = child.commands.at(-1).id;
    const chunks = [Buffer.from(`{"id":${id},"result":{"body":"`)];

    // Still under the limit after these.
    for (let index = 0; index < 23; index += 1) chunks.push(megabyte);
    // The end of the message arrives in the chunk that crosses the limit.
    chunks.push(
      Buffer.concat([megabyte, megabyte, Buffer.from(complete ? '"}}\0' : "")]),
    );
    const refused = assert.rejects(pending, /browser exited/u);
    await child.deliver(chunks);
    await refused;
    await browser.closed;
    assert.deepEqual(child.killed, ["SIGKILL"]);
  }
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
