import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";
import { deflateSync } from "node:zlib";

const root = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    return specifier.startsWith("@/")
      ? next(new URL(`${specifier.slice(2)}.ts`, root).href, context)
      : next(specifier, context);
  },
});

const { googleEngine } = await import("../src/server/engines/google.ts");
const { readGoogleInfoBox } = await import(
  "../src/server/engines/google-info-box.ts"
);
const { identifyExtras } = await import(
  "../src/server/engines/hidden-links.ts"
);
const { parseHtml } = await import("../src/server/engines/html.ts");
const { readImageSize } = await import("../src/server/engines/image-size.ts");
const { MetaSearch } = await import("../src/server/engines/metasearch.ts");
const { getBundledEngineSelectors, parseEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { shareExtras } = await import("../src/features/search/server/extras.ts");
const { isInfoBox } = await import("../src/features/search/lib/extras.ts");

// Parts of real pages, captured 2026-12-31 and reduced like the result pages
// next to them. The pictures are blank ones of the same size.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const selectors = getBundledEngineSelectors("google");
const ctx = { session: null, selectors };
const parse = (name, query, page = 1) =>
  googleEngine.parse(
    readFileSync(new URL(`info-box-${name}.html`, fixtures), "utf8"),
    { query, page, safeSearch: 1 },
    ctx,
  );
const read = (html) => readGoogleInfoBox(parseHtml(html), html);
const page = (parts) => `<div data-attrid="title">Rex</div>${parts}`;
const line = (label, value) =>
  `<div data-md="1001"><span class="w8qArf">${label}<span>: </span></span><span class="LrzXr">${value}</span></div>`;
const facts = (parts) =>
  read(page(parts))?.facts.map(({ label, value }) => [
    label,
    value.map(({ text }) => text).join(""),
  ]);
/** The address of a page that Google hides, as in engines-google.test.mjs. */
const hiddenLink = (length) =>
  `/goto?url=${Buffer.concat([
    Buffer.from([0x08, 0x01, 0x12, length + 62]),
    Buffer.alloc(length + 62, 7),
  ]).toString("base64url")}`;
/** A blank picture with a valid head; nothing decodes the rest. */
function png(width, height) {
  const bytes = Buffer.alloc(24);
  bytes.write("\x89PNG\r\n\x1a\n", "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return Buffer.concat([bytes, deflateSync(Buffer.alloc(64))]);
}

describe("google: info box", () => {
  for (const [name, query] of [
    ["person", "william shakespeare"],
    ["place", "kunsthaus zürich"],
    ["band", "radiohead"],
    ["book", "1984 book"],
  ]) {
    test(name, (t) => {
      const { extras, results } = parse(name, query);
      assert.deepEqual(extras.cards, []);
      const withoutLinks = JSON.stringify(extras.infoBox, (key, value) =>
        key === "hidden"
          ? { length: value.length }
          : key === "data"
            ? value.slice(0, 22)
            : value,
      );
      assert.ok(results.length >= 3);
      t.assert.snapshot(JSON.parse(withoutLinks));
    });
  }

  test("is only read from the first page", () => {
    assert.equal(parse("band", "radiohead", 2).extras, undefined);
  });

  test("needs to say more than a name", () => {
    const subtitle = '<div data-attrid="subtitle"><span>Town</span></div>';
    assert.equal(read(line("Height", "4 m")), undefined);
    assert.equal(read(page(subtitle)), undefined);
    assert.equal(read(page(subtitle + line("Mayor", "Ann"))).subtitle, "Town");
  });

  test("the search for the rest of a list is left out", () => {
    const link = (text) => `<a href="/search?q=${text}">${text}</a>`;
    for (const value of [
      `${link("One")}, ${link("Two")}<span> · </span>${link("More")}`,
      `${link("One")}, ${link("Two")} · ${link("More")}`,
    ]) {
      assert.deepEqual(facts(line("Awards", value)), [["Awards", "One, Two"]]);
    }
    assert.deepEqual(
      facts(line("Studied", `${link("One")} (1903) · ${link("More")}`)),
      [["Studied", "One (1903)"]],
    );
  });

  test("a button to another site is not a fact", () => {
    const button = line("Chat", `<a href="${hiddenLink(40)}">Online</a>`);
    assert.equal(facts(button), undefined);
    assert.deepEqual(facts(button + line("CEO", "Ann")), [["CEO", "Ann"]]);
  });

  test("a card is left out when a line says the same", () => {
    const card = (name, label, value) =>
      `<div data-attrid="lab/fact/1p/${name}"><div class="mIkrUd">${label}</div><div class="TLIZ"><span>${value}</span><div>Ulm</div></div></div>`;
    assert.deepEqual(
      facts(
        card("Born", "Born", "1879") +
          card("Alter", "Age", "45") +
          card("Died", "Died", "1955") +
          line("born", "14 March 1879") +
          line("Alter", "45 years"),
      ),
      [
        ["Died", "1955 · Ulm"],
        ["born", "14 March 1879"],
        ["Alter", "45 years"],
      ],
    );
  });

  test("two lists with the same heading are shown once", () => {
    const list = (heading, name) =>
      `<div><div>${heading}</div><div data-attrid="kc:/x" data-md="228">${item(name)}</div></div>`;
    const item = (name) =>
      `<div data-rentity="x"><div role="heading">${name}</div></div>`;
    assert.deepEqual(
      facts(
        line("Cast", "Ann") +
          list("Cast", "Bob") +
          list("Songs", "Do") +
          list("songs", "Re"),
      ),
      [
        ["Cast", "Ann"],
        ["Songs", "Do"],
      ],
    );
  });

  test("facts about something else on the page are left out", () => {
    const about = (id, parts) => `<div data-kpid="${id}">${parts}</div>`;
    assert.deepEqual(
      facts(line("Alone", "1")) &&
        read(
          about("a", page(line("Mine", "1"))) +
            about("b", line("Other", "2")) +
            line("Nobody", "3"),
        ).facts.map(({ label }) => label),
      ["Mine", "Nobody"],
    );
  });

  test("a picture is only taken from the page itself", () => {
    const box = (source, attributes = "", ids = "'dimg_0','dimg_1'") =>
      read(
        page(
          `${line("Height", "4 m")}<div data-attrid="image" ${attributes}><img id="dimg_1"></div><script>(function(){var s='${source}';var ii=[${ids}];_setImagesSrc(ii,s);})();</script>`,
        ),
      ).picture;
    const data = `data:image/png;base64,${png(90, 60).toString("base64")}`;
    const escaped = data.replaceAll("=", "\\x3d");

    assert.deepEqual(box(escaped, 'data-lpage="https://a.org/rex"'), {
      data,
      width: 90,
      height: 60,
      url: "https://a.org/rex",
    });
    // Where Google keeps a copy is not where the picture is from.
    assert.equal(
      box(data, 'data-lpage="https://encrypted-tbn0.gstatic.com/x"').url,
      undefined,
    );
    assert.equal(box(data, 'data-lpage="javascript:alert(1)"').url, undefined);

    for (const source of [
      "https://a.org/rex.png",
      "data:image/svg+xml;base64,PHN2Zz4=",
      'data:image/png;base64,"><script>',
      `data:image/png;base64,${png(56, 10).toString("base64")}`,
      `data:image/png;base64,${"A".repeat(70_000)}`,
    ])
      assert.equal(box(source), undefined, source.slice(0, 50));
    assert.equal(box(data, "", "'dimg_2'"), undefined);
  });

  test("a large picture comes before a small one", () => {
    const image = (index, ...size) =>
      `<div data-attrid="image"><img id="dimg_${index}"></div><script>(function(){var s='data:image/png;base64,${png(
        ...size,
      )
        .toString("base64")
        .replaceAll(
          "=",
          "\\x3d",
        )}';var ii=['dimg_${index}'];_setImagesSrc(ii,s);})();</script>`;
    const widthOf = (...parts) =>
      read(page(line("Height", "4 m") + parts.join(""))).picture?.width;

    assert.equal(widthOf(image(1, 72, 72), image(2, 239, 160)), 239);
    assert.equal(widthOf(image(1, 37, 56), image(2, 72, 72)), 37);
    assert.equal(widthOf(image(1, 56, 31)), undefined);
  });

  test("things with pictures are a list of their own", () => {
    const things = (kind, heading, items) =>
      `<div><div>${heading}</div><div data-attrid="kc:/x" data-md="${kind}">${items.join("")}</div></div>`;
    const item = (index, name, note, href = "", hasPicture = true) =>
      `<div data-rentity="x"><a href="${href}"><img id="dimg_${index}"><div><div role="heading">${name}</div><div>${note}</div></div></a></div>${hasPicture ? `<script>(function(){var s='data:image/png;base64,${png(80, 80).toString("base64").replaceAll("=", "\\x3d")}';var ii=['dimg_${index}'];_setImagesSrc(ii,s);})();</script>` : ""}`;
    const box = read(
      page(
        things("13", "Players", [
          item(1, "Ann", "Guard", "/search?q=Ann+B"),
          item(2, "Bob", ""),
          item(3, "Bob", "again"),
        ]) +
          things("23", "Songs", [item(4, "Creep", "Pablo · 1993")]) +
          things("228", "Albums", [item(5, "Kid A", "2000")]) +
          things("318", "Works", [item(6, "Ear", "", "", false)]) +
          line("Players", "Ann, Bob"),
      ),
    );
    const { picture } = box.lists[0].items[0];

    assert.match(picture, /^data:image\/png;base64,/u);
    assert.deepEqual(JSON.parse(JSON.stringify(box.lists)), [
      {
        title: "Players",
        items: [
          { name: "Ann", note: "Guard", picture, query: "Ann B" },
          { name: "Bob", picture, query: "Bob" },
        ],
      },
      {
        title: "Songs",
        items: [
          { name: "Creep", note: "Pablo · 1993", picture, query: "Creep Rex" },
        ],
        isRows: true,
      },
      {
        title: "Albums",
        items: [{ name: "Kid A", note: "2000", picture, query: "Kid A Rex" }],
      },
    ]);
    // Without pictures they are a line of text, and nothing is said twice.
    assert.deepEqual(
      box.facts.map(({ label }) => label),
      ["Works"],
    );
  });

  test("where to listen, read and play comes with the names of the sites", () => {
    const listen = (name) =>
      `<a class="JkUS4b" href="${hiddenLink(40)}"><img><div class="i3LlFf">${name}</div></a>`;
    const book = (name, terms) =>
      `<div class="Or3QGf"><a href="${hiddenLink(40)}"><div class="ZhosBf">${name}</div><div class="oYQBg">${terms}</div></a></div>`;
    const { offers } = read(
      page(
        `${line("Height", "4 m")}
        <div><div>Listen</div><div data-attrid="action:listen_artist">${listen("Deezer")}${listen("Deezer")}${listen("Spotify")}</div></div>
        <div data-attrid="lab/cluster/content/Anhören"><div data-attrid="action:listen_album">${listen("Tidal")}</div></div>
        <div><div>Read now</div><div data-attrid="kc:/book/book:get book actions">
          ${book("Kindle Store", "$5.99 · ebook")}${book("Audible", "2 months free · audiobook")}
        </div></div>
        <div id="rhs"><div data-attrid="WatchAction"><div role="list" aria-label="Play now">
          <a href="${hiddenLink(40)}"><div class="bclEt">Steam</div><div class="rsj3fb">$38.99</div></a>
        </div></div></div>`,
      ),
    );
    assert.deepEqual(
      offers.map(({ offers: sites, title }) => [
        title,
        ...sites.map(({ page: { result, site }, price, terms }) =>
          [site, new URL(result.url).hostname, price, terms].join(),
        ),
      ]),
      [
        ["Play now", "Steam,store.steampowered.com,,$38.99"],
        ["Listen", "Deezer,www.deezer.com,,", "Spotify,open.spotify.com,,"],
        ["Anhören", "Tidal,tidal.com,,"],
        [
          "Read now",
          "Kindle Store,www.amazon.com,$5.99,ebook",
          "Audible,www.audible.com,,2 months free · audiobook",
        ],
      ],
    );
  });

  test("others like it come last, under their own names", () => {
    const { lists } = read(
      page(
        `${line("Height", "4 m")}<div class="oIk2Cb"><div class="M6HR1c"><span role="heading">People also search for</span></div>
        <div role="listitem"><a href="/search?q=Up"><img id="dimg_1"><div><div role="heading">Up</div><div>2009</div></div></a></div>
        <div role="listitem"><div role="heading">No picture</div></div></div>
        <script>(function(){var s='data:image/png;base64,${png(80, 80).toString("base64").replaceAll("=", "\\x3d")}';var ii=['dimg_1'];_setImagesSrc(ii,s);})();</script>`,
      ),
    );
    assert.deepEqual(
      lists.map(({ items, title }) => [
        title,
        ...items.map(({ name, note, query }) => `${name}, ${note}: ${query}`),
      ]),
      [["People also search for", "Up, 2009: Up"]],
    );
  });

  test("a changed selector can be replaced and is checked", () => {
    const raw = structuredClone(selectors);
    raw.extra.infoFact = "div[";
    assert.throws(() => parseEngineSelectors("google", raw), /invalid CSS/u);
  });
});

describe("info box: size of a picture", () => {
  const webp = (kind, write) => {
    const bytes = Buffer.alloc(40);
    bytes.write(`RIFF\0\0\0\0WEBP${kind}`, "latin1");
    write(bytes);
    return bytes;
  };

  test("is read from each kind that Google sends", () => {
    const jpeg = Buffer.from(
      "ffd8ffe000104a46494600010100000100010000ffc0001108012c019003012200",
      "hex",
    );
    assert.deepEqual(readImageSize(jpeg), { width: 400, height: 300 });
    assert.deepEqual(readImageSize(png(7, 9)), { width: 7, height: 9 });
    assert.deepEqual(
      readImageSize(
        webp("VP8 ", (bytes) => {
          bytes.writeUInt16LE(344, 26);
          bytes.writeUInt16LE(296, 28);
        }),
      ),
      { width: 344, height: 296 },
    );
    assert.deepEqual(
      readImageSize(
        webp("VP8L", (bytes) => bytes.writeUInt32LE(343 | (295 << 14), 21)),
      ),
      { width: 344, height: 296 },
    );
    assert.deepEqual(
      readImageSize(
        webp("VP8X", (bytes) => {
          bytes.writeUIntLE(343, 24, 3);
          bytes.writeUIntLE(295, 27, 3);
        }),
      ),
      { width: 344, height: 296 },
    );
  });

  test("is unknown for anything else", () => {
    for (const bytes of [
      Buffer.alloc(0),
      Buffer.from("GIF89a"),
      Buffer.from("ffd8", "hex"),
      Buffer.from("ffd8ffe0ffff00000000000000", "hex"),
      png(0, 5),
      webp("VP8?", () => {}),
    ])
      assert.equal(readImageSize(bytes), undefined);
  });
});

describe("info box: on its way to the browser", () => {
  const { extras } = parse("place", "kunsthaus zürich");
  const { infoBox } = extras;
  const share = (infoBox) =>
    shareExtras({ infoBox, cards: [] }, true).infoboxes;

  test("links lead to pages that other engines know the address of", () => {
    const address = "https://de.wikipedia.org/wiki/Kunsthaus_Z%C3%BCrich";
    const { hidden } = infoBox.source.result;
    const known = {
      title: "Kunsthaus Zürich – Wikipedia",
      url: address.padEnd(hidden.length, "x").slice(0, hidden.length),
    };
    const box = identifyExtras(extras, [known]).infoBox;
    assert.equal(box.source.result.url, known.url);
    assert.equal(box.source.result.hidden, undefined);
    assert.ok(box.profiles.every(({ result }) => result.hidden));
    assert.equal(identifyExtras(undefined, [known]), undefined);
  });

  test("the browser gets links to this app instead of Google's", () => {
    const [box, ...others] = share(infoBox);
    assert.equal(others.length, 0);
    assert.deepEqual(share(undefined), []);
    assert.deepEqual(shareExtras(undefined, true), {
      area: undefined,
      cards: [],
      infoboxes: [],
    });
    assert.ok(isInfoBox(box));
    assert.ok(isInfoBox(JSON.parse(JSON.stringify(box))));
    assert.doesNotMatch(JSON.stringify(box), /google\.com/u);
    assert.deepEqual(
      box.profiles.map(({ site, url }) => [site, url]),
      [
        ["Instagram", "https://www.instagram.com/"],
        ["Facebook", "https://www.facebook.com/"],
        ["LinkedIn", "https://www.linkedin.com/"],
        ["YouTube", "https://www.youtube.com/"],
      ],
    );
    for (const { openUrl } of [box.source, ...box.profiles])
      assert.match(openUrl, /^\/api\/open\?r=/u);
  });

  test("stored boxes with other links or pictures are not shown", () => {
    const [box] = share(infoBox);
    const picture = { data: "data:image/png;base64,AA==", width: 9, height: 9 };
    assert.ok(isInfoBox({ ...box, picture }));

    for (const change of [
      { title: 1 },
      { facts: [{ label: "a", value: "b" }] },
      { rating: "5" },
      { source: { site: "a", url: "javascript:alert(1)" } },
      { profiles: [{ site: "a", openUrl: "https://a.org" }] },
      {
        lists: [
          {
            title: "a",
            items: [{ name: "b", query: "b", picture: "https://a.org/b.png" }],
          },
        ],
      },
      { scores: [{ value: "5/5", page: { site: "a", url: "//a.org" } }] },
      { scores: [{ value: 5, page: { site: "a" } }] },
      ...[{ openUrl: "https://a.org" }, { url: "javascript:alert(1)" }].map(
        (page) => ({
          offers: [{ notes: [], offers: [{ page: { site: "a", ...page } }] }],
        }),
      ),
      {
        offers: [
          {
            notes: [],
            offers: [{ page: { site: "a" }, logo: "https://a.org/a.png" }],
          },
        ],
      },
      { offers: undefined },
      { picture: { ...picture, data: "https://a.org/tracker.png" } },
      { picture: { ...picture, url: "javascript:alert(1)" } },
    ])
      assert.equal(isInfoBox({ ...box, ...change }), false);
    assert.equal(isInfoBox(null), false);
  });

  test("a search passes on the box of whichever engine has one", async () => {
    const engine = (id, extras) => ({
      id,
      ...(id === "google" ? { readAnswer: () => null } : {}),
      displayName: id,
      weight: 1,
      createSession: () => null,
      buildRequest: () => ({ method: "GET", url: `https://${id}.test/` }),
      detectBlock: () => null,
      parse: () => ({
        results: [{ title: id, url: `https://${id}.test/page` }],
        suggestions: [],
        hasMore: false,
        extras,
      }),
    });
    const query = { query: "x", page: 1, safeSearch: 1, answer: true };
    const slow = Promise.withResolvers();
    const create = (engines, isSlow) =>
      new MetaSearch({
        engines,
        fetch: async (id) => {
          if (isSlow && id === "google") await slow.promise;
          return {
            status: 200,
            url: "https://a.test/",
            headers: new Headers(),
            body: "",
          };
        },
        selectors: () => selectors,
        log: () => {},
      });
    const search = (engines) => create(engines).search(query);

    const found = await search([engine("bing"), engine("google", extras)]);
    assert.equal(found.extras.infoBox.title, "Kunsthaus Zürich");
    assert.equal((await search([engine("bing")])).extras, undefined);

    // Nobody waits for a slow engine. Its box can be had from the answer.
    const metasearch = create(
      [
        engine("bing"),
        engine("brave"),
        engine("duckduckgo"),
        engine("google", extras),
      ],
      true,
    );
    const early = await metasearch.search(query, { settle: true });
    assert.equal(early.extras, undefined);
    assert.equal(early.answer.readExtras(), undefined);
    slow.resolve();
    while (!early.answer.isFinal) await early.answer.changed();
    assert.equal(early.answer.readExtras().infoBox.title, "Kunsthaus Zürich");
    const again = await metasearch.search(query, { settle: true });
    assert.equal(again.cache, "fresh");
    assert.equal(again.answer.readExtras().infoBox.title, "Kunsthaus Zürich");
  });
});
