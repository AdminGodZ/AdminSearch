import assert from "node:assert/strict";
import test from "node:test";

import {
  bingEngine,
  bingImages,
  bingVideos,
} from "../src/server/engines/bing.ts";
import {
  confirmBingAccess,
  createBingAccess,
  prepareBingAccess,
  visitBing,
} from "../src/server/engines/bing-access.ts";
import { resetBrowserLaneAvailability } from "../src/server/engines/browser.ts";
import {
  createEngineRuntime,
  createTabSearch,
} from "../src/server/engines/index.ts";
import { getEngineSelectors } from "../src/server/engines/selectors.ts";

const MINUTE = 60_000;
const cookies = { MUID: "visitor", _EDGE_S: "F=1&SID=1", ak_bmsc: "token" };
const answer = (overrides = {}) => ({
  status: 200,
  url: "https://www.bing.com/",
  headers: new Headers(),
  body: "<html></html>",
  cookies,
  ...overrides,
});
const query = { query: "carrot cake", page: 1, safeSearch: 1 };

/** Counts visits; `reply` answers them. */
function visitor(reply = async () => answer()) {
  const requests = [];
  return {
    requests,
    fetchPage: (request) => {
      requests.push(request);
      return reply(request);
    },
  };
}

function withBrowser(t, available = true) {
  resetBrowserLaneAvailability(available);
  t.after(() => resetBrowserLaneAvailability());
}

test("a visit opens Bing's home page once and keeps its cookies", async () => {
  const access = createBingAccess();
  const { requests, fetchPage } = visitor();
  const outcomes = [];
  const now = () => 1_000;

  await Promise.all([
    visitBing(access, fetchPage, (outcome) => outcomes.push(outcome), now),
    visitBing(access, fetchPage, (outcome) => outcomes.push(outcome), now),
  ]);

  assert.deepEqual(requests, [
    { method: "GET", url: "https://www.bing.com/", browser: { cookies: true } },
  ]);
  assert.deepEqual(access.cookies, cookies);
  assert.deepEqual(outcomes, ["passed, browser visit took 0 ms"]);
});

test("a failed visit is not repeated at once", async () => {
  for (const reply of [
    async () => {
      throw new Error("browser exited");
    },
    async () => answer({ status: 403 }),
    async () => answer({ cookies: {} }),
    async () => answer({ cookies: undefined }),
  ]) {
    const access = createBingAccess();
    const { requests, fetchPage } = visitor(reply);
    let time = MINUTE;
    const now = () => time;

    await visitBing(access, fetchPage, undefined, now);
    time += 4 * MINUTE;
    await visitBing(access, fetchPage, undefined, now);
    assert.equal(access.cookies, undefined);
    assert.equal(requests.length, 1);

    time += 2 * MINUTE;
    await visitBing(access, fetchPage, undefined, now);
    assert.equal(requests.length, 2);
  }
});

test("a search never waits for the visit it starts", async (t) => {
  withBrowser(t);
  const access = createBingAccess();
  let finish;
  const { requests, fetchPage } = visitor(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(answer());
      }),
  );

  assert.equal(prepareBingAccess(access, fetchPage), undefined);
  prepareBingAccess(access, fetchPage);
  assert.equal(requests.length, 1);
  assert.equal(access.cookies, undefined);

  finish();
  await access.visit;
  assert.deepEqual(access.cookies, cookies);
});

test("nothing is visited without a browser", (t) => {
  withBrowser(t, false);
  const { requests, fetchPage } = visitor();
  prepareBingAccess(createBingAccess(), fetchPage);
  assert.equal(requests.length, 0);
});

test("cookies are renewed while they still work and dropped when they expire", async (t) => {
  withBrowser(t);
  const access = createBingAccess();
  const { requests, fetchPage } = visitor();
  let time = MINUTE;
  const now = () => time;
  const search = () => {
    prepareBingAccess(access, fetchPage, undefined, now);
    confirmBingAccess(access, 10);
  };

  await visitBing(access, fetchPage, undefined, now);
  time += 89 * MINUTE;
  search();
  assert.equal(requests.length, 1);

  time += 2 * MINUTE;
  search();
  assert.equal(requests.length, 2);
  assert.deepEqual(access.cookies, cookies, "still used during the renewal");
  await access.visit;

  time += 111 * MINUTE;
  search();
  assert.equal(access.cookies, undefined);
  assert.equal(requests.length, 3);
});

test("cookies that bring no usable page three times in a row are replaced", async (t) => {
  withBrowser(t);
  const access = createBingAccess();
  const { requests, fetchPage } = visitor();
  let time = MINUTE;
  const search = () =>
    prepareBingAccess(access, fetchPage, undefined, () => time);

  await visitBing(access, fetchPage, undefined, () => time);
  time += 10 * MINUTE;

  // One usable page in between starts the count again; an empty one does not.
  search();
  search();
  confirmBingAccess(access, 7);
  search();
  confirmBingAccess(access, 0);
  search();
  search();
  assert.deepEqual(access.cookies, cookies);
  assert.equal(requests.length, 1);

  search();
  assert.equal(access.cookies, undefined);
  assert.equal(requests.length, 2);
});

test("web, image and video requests carry the cookies next to the market", () => {
  const selectors = getEngineSelectors("bing");

  for (const engine of [bingEngine, bingImages, bingVideos]) {
    const session = engine.createSession();
    const cookiesFor = (language) =>
      engine.buildRequest({ ...query, language }, { session, selectors })
        .cookies;

    assert.equal(cookiesFor(undefined), undefined);
    session.access.cookies = cookies;
    assert.deepEqual(cookiesFor(undefined), cookies);
    assert.deepEqual(cookiesFor("de-CH"), {
      ...cookies,
      _EDGE_CD: "m=de-CH&u=de",
      _EDGE_S: "mkt=de-CH&ui=de",
    });
  }
});

test("all tabs of a process share one visit", async (t) => {
  withBrowser(t);
  const runtime = createEngineRuntime();
  const visits = [];
  const sent = [];
  const fetch = async (engine, request) => {
    if (request.browser) {
      visits.push(request.url);
      return answer();
    }
    sent.push([engine, request.cookies?.MUID]);
    return answer({ body: "", cookies: undefined });
  };
  const search = (tab, text) =>
    createTabSearch(tab, runtime, { fetch }).search(
      { ...query, query: text },
      { engines: ["bing"] },
    );

  await search("images", "first");
  await runtime.bing.visit;
  await search("videos", "second");
  await search("all", "third");
  await search("news", "fourth");

  assert.deepEqual(visits, ["https://www.bing.com/"]);
  // The first search went ahead without waiting. News works without cookies.
  assert.equal(sent[0][1], undefined);
  const last = sent.map(([, visitorId]) => visitorId);
  assert.ok(last.slice(1, -1).includes("visitor"));
  assert.equal(last.at(-1), undefined);
});
