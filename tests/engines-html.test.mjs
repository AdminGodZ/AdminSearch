import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import {
  elementText,
  MAX_DEPTH,
  MAX_ELEMENTS,
  MarkupLimitError,
  parseHtml,
  queryAll,
  queryOne,
} from "../src/server/engines/html.ts";
import {
  createEngineRuntime,
  createTabSearch,
} from "../src/server/engines/index.ts";
import { getBundledEngineSelectors } from "../src/server/engines/selectors.ts";

test("elementText leaves out inline styles and scripts", () => {
  const document = parseHtml(
    '<a><style data-emotion="css x">.x{color:red}</style><h2>A &amp; B</h2><script>track()</script></a>',
  );
  assert.equal(elementText(queryOne(document, "a")), "A & B");
  assert.equal(elementText(document), "A & B");
});

test("elementText keeps entities, right-to-left text and emoji", () => {
  assert.equal(
    elementText(
      parseHtml("<p>&#8207;שלום &lt;b&gt;&nbsp;עולם &#x1F600; caf&eacute;</p>"),
    ),
    "\u200Fשלום <b> עולם 😀 café",
  );
});

// The cost of parsing and selecting grows with elements times depth. These
// tests check that oversized markup is refused, never how long it takes.

const fixtures = new URL("./fixtures/engines/", import.meta.url);
const tooDeep = `<html><body>${"<div>".repeat(MAX_DEPTH)}`;

function depthOf(document) {
  let depth = 0;
  let level = document.children;

  while (level.length > 0) {
    depth += 1;
    level = level.flatMap((node) => node.children ?? []);
  }

  return depth;
}

test("parseHtml refuses markup that is too deep or has too many elements", () => {
  const nested = (n) => `${"<div>".repeat(n)}${"</div>".repeat(n)}`;
  assert.equal(queryAll(parseHtml(nested(MAX_DEPTH)), "div").length, MAX_DEPTH);
  assert.throws(() => parseHtml(nested(MAX_DEPTH + 1)), MarkupLimitError);
  // Depth counts open ancestors, not elements.
  assert.ok(parseHtml(nested(MAX_DEPTH).repeat(3)));

  const flat = (n) => "<br>".repeat(n);
  assert.equal(parseHtml(flat(MAX_ELEMENTS)).children.length, MAX_ELEMENTS);
  assert.throws(() => parseHtml(flat(MAX_ELEMENTS + 1)), MarkupLimitError);
});

test("real pages stay far below the markup limits", () => {
  const pages = readdirSync(fixtures, { recursive: true }).filter((name) =>
    name.endsWith(".html"),
  );
  assert.ok(pages.length >= 30);

  for (const name of pages) {
    const document = parseHtml(readFileSync(new URL(name, fixtures), "utf8"));
    assert.ok(queryAll(document, "*").length * 4 < MAX_ELEMENTS, name);
    assert.ok(depthOf(document) * 4 < MAX_DEPTH, name);
  }
});

function searchWith(tab, bodyFor) {
  return createTabSearch(tab, createEngineRuntime(), {
    log: () => {},
    selectors: getBundledEngineSelectors,
    fetch: async (engine, request) => ({
      status: 200,
      url: request.url,
      headers: new Headers({ "content-type": "text/html" }),
      body: bodyFor(engine),
    }),
  }).search({ query: "rust", page: 1, safeSearch: 1 });
}

test("oversized markup fails its own engine and leaves the others alone", async () => {
  const healthy = readFileSync(
    new URL("mojeek/rust-page1.html", fixtures),
    "utf8",
  );
  const { engines, results } = await searchWith("all", (engine) =>
    engine === "mojeek" ? healthy : tooDeep,
  );

  assert.equal(engines.length, 5);
  for (const { engine, status, reason } of engines) {
    if (engine === "mojeek") {
      assert.equal(status, "ok");
    } else {
      assert.equal(status, "error", engine);
      assert.match(reason, /nested too deeply/u, engine);
    }
  }
  assert.equal(results.length, 10);
});

for (const tab of ["images", "videos", "news"]) {
  test(`oversized markup is never an empty result (${tab})`, async () => {
    const { engines } = await searchWith(tab, () => tooDeep);
    assert.equal(engines.length, tab === "videos" ? 4 : 5);
    for (const { engine, status } of engines) {
      assert.match(status, /^(?:error|parse-error)$/u, engine);
    }
  });
}
