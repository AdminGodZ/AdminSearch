import assert from "node:assert/strict";
import test from "node:test";

import {
  createOpenPath,
  openHiddenResult,
  readOpenParam,
} from "../src/features/search/server/open-link.ts";

const hidden = (name, length = 60) => ({
  title: `Alpine flowers ${name} ...`,
  url: "https://www.example.org/guide",
  engines: ["google"],
  hidden: { link: `https://www.google.com/goto?url=${name}`, length },
});
const paramOf = (path) =>
  new URL(path, "https://search.test").searchParams.get("r");

test("a hidden result survives its link, and only unchanged", () => {
  const result = hidden("a");
  const path = createOpenPath(result);
  assert.match(path, /^\/api\/open\?r=[\w-]+\.[\w-]{22}$/u);
  const { title, url, hidden: link } = result;
  assert.deepEqual(readOpenParam(paramOf(path)), { title, url, hidden: link });

  const [payload, signature] = paramOf(path).split(".");
  const forged = Buffer.from(
    JSON.stringify(["https://www.google.com/goto?url=evil", 60, url, title]),
  ).toString("base64url");
  for (const value of [
    null,
    "",
    ".",
    payload,
    `${payload}.`,
    `${forged}.${signature}`,
    `${payload}.${signature.slice(1)}A`,
    "x".repeat(10_000),
  ])
    assert.equal(readOpenParam(value), undefined, String(value).slice(0, 40));
});

test("links stay valid across restarts only with a secret from the owner", async (t) => {
  t.after(() => {
    delete process.env.RESULT_LINK_SECRET;
  });
  const before = paramOf(createOpenPath(hidden("b")));
  process.env.RESULT_LINK_SECRET = "from the owner";
  assert.equal(readOpenParam(before), undefined);
  assert.ok(readOpenParam(paramOf(createOpenPath(hidden("b")))));
});

test("Google is asked first and only once per link", async () => {
  let asked = 0;
  const options = {
    open: async () => {
      asked += 1;
      return { url: "https://example.org/found" };
    },
    searchSite: async () => assert.fail("no need to search"),
  };
  for (let click = 0; click < 2; click += 1)
    assert.deepEqual(await openHiddenResult(hidden("c"), options), {
      url: "https://example.org/found",
    });
  assert.equal(asked, 1);
});

test("the other engines help out while Google makes people wait", async () => {
  const url = "https://www.example.org/guide/alpine-flowers";
  const queries = [];
  const searchSite = async (query) => {
    queries.push(query);
    return [
      { title: "Alpine flowers", url: "https://www.example.org/short" },
      { title: "Alpine flowers d - Example", url },
    ];
  };
  assert.deepEqual(
    await openHiddenResult(hidden("d", url.length), {
      open: async () => ({ waitMs: 14_000 }),
      searchSite,
    }),
    { url },
  );
  assert.deepEqual(queries, ["Alpine flowers d site:example.org"]);

  // Google failing altogether is no different.
  assert.deepEqual(
    await openHiddenResult(hidden("e", url.length), {
      open: async () => {
        throw new Error("offline");
      },
      searchSite,
    }),
    { url },
  );
});

test("a site that is only named is not searched", async () => {
  const result = { ...hidden("h"), url: "" };
  assert.deepEqual(readOpenParam(paramOf(createOpenPath(result))).url, "");
  assert.deepEqual(
    await openHiddenResult(result, {
      open: async () => ({ waitMs: 9_000 }),
      searchSite: async () => assert.fail("nowhere to search"),
    }),
    { waitMs: 9_000 },
  );
});

test("without an address the visitor learns how long to wait, or that it failed", async () => {
  const waiting = { open: async () => ({ waitMs: 9_000 }) };
  assert.deepEqual(await openHiddenResult(hidden("f"), waiting), {
    waitMs: 9_000,
  });
  assert.deepEqual(
    await openHiddenResult(hidden("f"), {
      ...waiting,
      searchSite: async () => {
        throw new Error("busy");
      },
    }),
    { waitMs: 9_000 },
  );
  assert.equal(
    await openHiddenResult(hidden("g"), { open: async () => undefined }),
    undefined,
  );
});
