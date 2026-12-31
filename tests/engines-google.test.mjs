import assert from "node:assert/strict";
import { createCipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import {
  encodePlace,
  googleEngine,
  googleLocale,
} from "../src/server/engines/google.ts";
import {
  createLinkUnlocker,
  openGoogleLink,
  readGoogleLink,
} from "../src/server/engines/google-links.ts";
import {
  getBundledEngineSelectors,
  parseEngineSelectors,
} from "../src/server/engines/selectors.ts";
import { EngineParseError } from "../src/server/engines/types.ts";

// Real pages captured 2026-12-31 through the browser lane from a hosting
// network. Scripts, pictures and tracking fields were removed, and every
// link token was replaced by a made-up one of the same length.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const readFixture = (name) => readFileSync(new URL(name, fixtures), "utf8");
const selectors = getBundledEngineSelectors("google");
const ctx = { session: null, selectors };
const query = { query: "rust borrow checker", page: 1, safeSearch: 1 };
const searched = {
  "web-de-month.html": "bundesrat",
  "web-direct-links.html": "graph based phishing detection",
  "web-misspelled.html": "recieve defintion of entropy",
};
const parse = (name) =>
  googleEngine.parse(
    readFixture(name),
    { ...query, query: searched[name] ?? query.query },
    ctx,
  );
const response = (overrides = {}) => ({
  status: 200,
  url: "https://www.google.com/search?q=x",
  headers: new Headers(),
  body: '<div id="cnt"></div>',
  ...overrides,
});

/** A link token whose address has `length` bytes. */
function tokenFor(length, fill = 7) {
  const size = length + (length > 127 ? 63 : 62);
  const varint = size < 128 ? [size] : [(size & 0x7f) | 0x80, size >> 7];
  return Buffer.concat([
    Buffer.from([0x08, 0x01, 0x12, ...varint]),
    Buffer.alloc(size, fill),
  ]).toString("base64url");
}

/** The attribute that hides `link` behind `steps` squarings. */
function puzzleFor(link, { steps = 5, target } = {}) {
  const modulus = (BigInt(1) << BigInt(127)) - BigInt(1);
  const base = BigInt("0x1234567890abcdef1234567890abcdef") % modulus;
  const bytes = (value, size) => {
    const hex = value.toString(16);
    return Buffer.from(
      hex.padStart(size ?? hex.length + (hex.length % 2), "0"),
      "hex",
    );
  };
  let value = base;
  for (let step = 0; step < steps; step += 1) value = (value * value) % modulus;
  const nonce = Buffer.from([1, 2, 3, 4]);
  const cipher = createCipheriv(
    "aes-256-gcm",
    createHash("sha256").update(bytes(value)).digest(),
    Buffer.concat([Buffer.alloc(8), nonce]),
  );
  const sealed = Buffer.concat([
    cipher.update(link),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return JSON.stringify([
    [
      2,
      null,
      [
        bytes(modulus).toString("base64"),
        bytes(base).toString("base64"),
        (target ?? bytes(BigInt.asUintN(64, value), 16)).toString("base64"),
        5000,
      ],
    ],
    [2, nonce.toString("base64"), sealed.toString("base64")],
  ]);
}

describe("google: result pages", () => {
  for (const name of [
    "web-rust-borrow-checker.html",
    "web-misspelled.html",
    "web-direct-links.html",
    "web-de-month.html",
  ]) {
    test(name, (t) => {
      const page = parse(name);
      t.assert.snapshot({
        ...page,
        results: page.results.map(({ hidden, ...result }) => ({
          ...result,
          ...(hidden ? { hiddenLength: hidden.length } : {}),
        })),
      });
      for (const { hidden } of page.results) {
        if (hidden)
          assert.match(hidden.link, /^https:\/\/www\.google\.com\/goto\?url=/u);
      }
    });
  }

  test("the address is known at once when Google shows all of it", () => {
    const { results } = parse("web-rust-borrow-checker.html");
    const known = results.find(({ hidden }) => !hidden);
    assert.equal(
      known.url,
      "https://viralinstruction.com/posts/borrowchecker/",
    );
  });

  test("the place of a page is known where it matters", () => {
    const areaOf = (note, page = 1) =>
      googleEngine.parse(
        readFixture("web-rust-borrow-checker.html").replace(
          '<div id="search">',
          `<div id="oFNiHe"><div role="heading">${note}</div></div>$&`,
        ),
        { ...query, page },
        ctx,
      ).extras?.area;
    const named = '<span class="BBwThe">Zürich, Switzerland</span>';
    assert.deepEqual(areaOf(named), { name: "Zürich, Switzerland" });
    assert.equal(areaOf(named, 2), undefined);
    assert.deepEqual(
      areaOf(`<span class="gm7Ysb">Can't determine location</span>`),
      {},
    );
    assert.equal(areaOf("Including results for <b>rust</b>"), undefined);
  });

  test("a page without results is honest, changed markup is an error", () => {
    assert.deepEqual(parse("web-no-results.html"), {
      results: [],
      suggestions: [],
      correction: undefined,
      extras: { area: undefined, infoBox: undefined, cards: [] },
      hasMore: false,
    });
    assert.throws(
      () =>
        googleEngine.parse(
          '<div id="cnt"><div id="rso"><div class="new">x</div></div></div>',
          query,
          ctx,
        ),
      EngineParseError,
    );
  });

  test("a page about a single word of the query is an error", () => {
    // What a shared address got for "symptoms of vitamin d deficiency".
    const rows = [
      "Signs and Symptoms of Ebola Disease",
      "What are the Symptoms of Atrial Fibrillation?",
      "Definition of symptom - NCI Dictionary of Cancer Terms",
      "Symptoms - Schizophrenia",
      "Symptoms of COVID-19",
    ].map(
      (title, index) =>
        `<div data-rpos="${index}"><a href="/goto?url=${tokenFor(60 + index)}"><h3>${title}</h3><cite>https://example${index}.org</cite></a></div>`,
    );
    const ask = (text, extra = "") =>
      googleEngine.parse(
        `<div id="cnt">${extra}<div id="rso">${rows.join("")}</div></div>`,
        { ...query, query: text },
        ctx,
      );

    assert.throws(
      () => ask("symptoms of vitamin d deficiency"),
      /nothing to do with the query/u,
    );
    assert.equal(ask("symptoms").results.length, 5);
    // A corrected spelling only excuses a page that is about it.
    const correction = (text) => `<a href="/search?spell=1">${text}</a>`;
    assert.equal(ask("smyptons", correction("symptoms")).results.length, 5);
    assert.throws(
      () =>
        ask(
          "simptoms of vitamine d defisiency",
          correction("symptoms of vitamin d deficiency"),
        ),
      /nothing to do with the query/u,
    );
  });

  test("the offer to read more is not part of a snippet", () => {
    const snippets = (text) =>
      googleEngine
        .parse(
          `<div id="cnt"><div id="rso"><div data-rpos="1"><a href="/goto?url=${tokenFor(60)}"><h3>Rust</h3><cite>https://a.org</cite></a><div class="VwiC3b">${text}</div></div></div></div>`,
          query,
          ctx,
        )
        .results.map(({ snippet }) => snippet);
    assert.deepEqual(
      snippets('Rules for <em>borrowing</em>. <a href="/goto">Read more</a>'),
      ["Rules for borrowing."],
    );
    assert.deepEqual(snippets('See <a href="/x">the book</a> first'), [
      "See the book first",
    ]);
  });

  test("a result of an unknown site without any address is left out", () => {
    const row = (site) =>
      `<div data-rpos="1"><a href="/goto?url=${tokenFor(60)}"><h3>T ${site}</h3><span class="VuuXrf">${site} · someone</span><cite>3 comments</cite></a></div>`;
    const { results } = googleEngine.parse(
      `<div id="cnt"><div id="rso">${row("Reddit")}${row("Nobody Knows")}</div></div>`,
      query,
      ctx,
    );
    assert.deepEqual(
      results.map(({ facts, snippet, url }) => [url, snippet, facts]),
      [["https://www.reddit.com/", undefined, ["someone", "3 comments"]]],
    );
  });

  test("the selectors can be replaced like those of any other engine", () => {
    const raw = JSON.parse(
      readFileSync(
        new URL("../src/server/engines/config/google.json", import.meta.url),
        "utf8",
      ),
    );
    raw.extra.siteName = "span[";
    assert.throws(() => parseEngineSelectors("google", raw), /invalid CSS/u);
  });
});

describe("google: requests", () => {
  const params = (overrides) => {
    const request = googleEngine.buildRequest({ ...query, ...overrides }, ctx);
    assert.equal(request.browser.document, 'id="cnt"');
    return Object.fromEntries(new URL(request.url).searchParams);
  };

  test("carry language, country, filters and page", () => {
    assert.deepEqual(params({}), {
      q: "rust borrow checker",
      hl: "en",
      gl: "us",
    });
    assert.deepEqual(
      params({ language: "de-CH", safeSearch: 2, timeRange: "week", page: 3 }),
      {
        q: "rust borrow checker",
        hl: "de",
        gl: "ch",
        safe: "active",
        tbs: "qdr:w",
        start: "20",
      },
    );
    assert.equal(params({ safeSearch: 0 }).safe, "off");
  });

  test("tell where the visitor is, in the way Google writes it", () => {
    assert.equal(encodePlace("Brazil"), "w CAIQICIGQnJhemls");
    assert.equal(params({ place: "Zürich" }).uule, "w CAIQICIHWsO8cmljaA==");
    assert.equal(params({}).uule, undefined);
    assert.equal(params({ place: "" }).uule, undefined);

    // The length of a long name takes two bytes.
    const long = "東".repeat(60);
    const bytes = Buffer.from(encodePlace(long).slice(2), "base64");
    assert.deepEqual([...bytes.subarray(4, 7)], [34, (180 & 127) | 128, 1]);
    assert.equal(bytes.subarray(7).toString(), long);
  });

  test("the answer of its AI is only waited for when it is wanted", () => {
    const { browser } = googleEngine.buildRequest(
      { ...query, answer: true },
      ctx,
    );
    assert.deepEqual(browser.more, {
      rest: 'data-subtree="aimc"',
      later: { marker: 'data-async-type="folsrch"', path: "/async/folsrch" },
    });
    assert.equal(googleEngine.buildRequest(query, ctx).browser.more, undefined);
  });

  test("use Google's own language codes", () => {
    assert.deepEqual(googleLocale("fr"), { hl: "fr", gl: undefined });
    assert.deepEqual(googleLocale("zh-TW"), { hl: "zh-TW", gl: "TW" });
    assert.deepEqual(googleLocale("he"), { hl: "iw", gl: undefined });
    assert.deepEqual(googleLocale("en-GB"), { hl: "en", gl: "GB" });
  });

  test("Google's own words are in the language of the interface", () => {
    assert.deepEqual(googleLocale(undefined, "de"), { hl: "de", gl: "US" });
    assert.deepEqual(googleLocale("fr-CH", "de"), { hl: "fr", gl: "CH" });
  });
});

describe("google: blocks", () => {
  test("only a page with results counts as one", () => {
    const detect = (overrides) =>
      googleEngine.detectBlock(response(overrides), { selectors })?.kind;
    assert.equal(detect({}), undefined);
    assert.equal(
      detect({
        status: 429,
        url: "https://www.google.com/sorry/index?continue=x",
        body: "unusual traffic",
      }),
      "captcha",
    );
    assert.equal(detect({ status: 429 }), "rate-limited");
    assert.equal(detect({ status: 403 }), "forbidden");
    assert.equal(detect({ status: 500 }), "unexpected");
    assert.equal(detect({ body: "<script>check()</script>" }), "unexpected");
  });
});

describe("google: links", () => {
  test("a link gives away the length of its address, short or long", () => {
    for (const length of [20, 65, 66, 127, 128, 150, 900]) {
      const link = readGoogleLink(`/goto?url=${tokenFor(length)}`);
      assert.equal(link.length, length);
    }
  });

  test("links that name their address need no detour, others are refused", () => {
    assert.deepEqual(readGoogleLink("https://patents.google.com/patent/X"), {
      url: "https://patents.google.com/patent/X",
    });
    assert.deepEqual(
      readGoogleLink("/url?q=1&url=https%3A%2F%2Fexample.org%2Fa"),
      { url: "https://example.org/a" },
    );
    for (const href of [
      "/search?q=more",
      "/goto",
      "/goto?url=AAAA",
      `/goto?url=${tokenFor(3)}`,
      "javascript:alert(1)",
      "/url?url=javascript:alert(1)",
    ])
      assert.equal(readGoogleLink(href), undefined, href);
  });

  test("the puzzle unlocks the link a browser would follow", () => {
    const unlock = createLinkUnlocker();
    assert.equal(unlock(puzzleFor("/goto?url=one")), "/goto?url=one");
    assert.equal(unlock(puzzleFor("/goto?url=two")), "/goto?url=two");
    assert.equal(unlock(undefined), undefined);

    for (const broken of ["", "{}", "[]", "[[2,null,[1,2,3]],[2,4,5]]", "nope"])
      assert.equal(unlock(broken), undefined, broken);

    const [work, box] = JSON.parse(puzzleFor("/goto?url=three"));
    const sealed = Buffer.from(box[2], "base64");
    sealed[0] ^= 1;
    assert.equal(
      unlock(
        JSON.stringify([work, [box[0], box[1], sealed.toString("base64")]]),
      ),
      undefined,
    );
  });

  test("a puzzle without a solution does not hold up the app", () => {
    const unlock = createLinkUnlocker();
    const started = performance.now();
    for (let index = 0; index < 20; index += 1)
      assert.equal(
        unlock(puzzleFor("x", { target: Buffer.alloc(8, index) })),
        undefined,
      );
    assert.ok(performance.now() - started < 1_500);
  });

  test("a click asks Google once and follows only to other sites", async () => {
    const asked = [];
    const answer =
      (status, location, body = "") =>
      (engine, request) => {
        asked.push([engine, request.url, request.keepRedirect]);
        return Promise.resolve({
          status,
          url: request.url,
          headers: new Headers(location ? { location } : {}),
          body,
        });
      };
    const link = `https://www.google.com/goto?url=${tokenFor(60)}`;

    assert.deepEqual(
      await openGoogleLink(
        link,
        undefined,
        answer(302, "https://shop.test/a?b=1&srsltid=AfmX&c=%20"),
      ),
      { url: "https://shop.test/a?b=1&c=%20" },
    );
    assert.deepEqual(asked, [["google", link, true]]);
    assert.deepEqual(
      await openGoogleLink(
        link,
        undefined,
        answer(200, null, '{"delayMillis":14644}'),
      ),
      { waitMs: 14_644 },
    );
    assert.deepEqual(
      await openGoogleLink(link, undefined, answer(200, null, "please wait")),
      { waitMs: 30_000 },
    );
    for (const refused of [
      answer(302, "https://www.google.com/sorry/index?continue=x"),
      answer(302, "javascript:alert(1)"),
      answer(429),
    ])
      assert.equal(await openGoogleLink(link, undefined, refused), undefined);

    asked.length = 0;
    for (const other of [
      "https://example.org/goto?url=x",
      "https://www.google.com/search?q=x",
      "http://127.0.0.1/goto",
      "x",
    ])
      assert.equal(
        await openGoogleLink(other, undefined, answer(302)),
        undefined,
      );
    assert.deepEqual(asked, []);
  });
});

test("google: the first search gets time for the browser to start", () => {
  const key = Symbol.for("adminsearch.browser-lane");
  const before = globalThis[key];

  try {
    globalThis[key] = { lane: { state: "stopped" } };
    assert.equal(googleEngine.patienceMs(), 0, "nobody waits for that");
    assert.ok(googleEngine.startupMs() > 3_000);
    globalThis[key] = { lane: { state: "ready" } };
    const usual = googleEngine.patienceMs();
    assert.ok(usual > 0);
    assert.equal(googleEngine.startupMs(), 0);
    // Started ahead of the search, it is worth waiting for.
    globalThis[key] = { lane: { state: "starting" } };
    assert.ok(googleEngine.patienceMs() > usual);
    assert.ok(googleEngine.startupMs() > 3_000);
    globalThis[key] = { lane: { state: "new" } };
    assert.ok(googleEngine.patienceMs() > usual);
    assert.equal(googleEngine.startupMs(), 0);
  } finally {
    globalThis[key] = before;
  }
});
