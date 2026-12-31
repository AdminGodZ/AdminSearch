import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { readFormula } from "../src/server/engines/formula.ts";
import { googleEngine } from "../src/server/engines/google.ts";
import {
  completePageAnswer,
  createAnswerStream,
} from "../src/server/engines/google-answer-markup.ts";
import { getBundledEngineSelectors } from "../src/server/engines/selectors.ts";

// Real answers captured 2026-12-31 through the browser lane from a hosting
// network. Only what the reader looks at was kept: programs, pictures, styles
// and tracking fields were removed, ids were renamed, and every link token was
// replaced by a made-up one of the same length.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const readFixture = (name) => readFileSync(new URL(name, fixtures), "utf8");
const selectors = getBundledEngineSelectors("google");
const marker = selectors.extra.answerMarker;
const pageEnd = selectors.extra.pageEnd;
/** A results page that asks for its answer itself. */
const announcing = `<div id="cnt"><div ${selectors.extra.laterAnswerMarker}></div></div>`;

const streamOf = (...pieces) =>
  new ReadableStream({
    start(controller) {
      for (const piece of pieces) {
        if (piece instanceof Error) return controller.error(piece);
        controller.enqueue(piece);
      }
      controller.close();
    },
  });
const readAll = async (body, more) => {
  const versions = [];
  const answer = googleEngine.readAnswer(
    { status: 200, url: "", headers: new Headers(), body, more },
    { session: null, selectors },
  );
  for await (const version of answer ?? []) versions.push(version);
  return versions;
};
/** Cuts a text into pieces of about `size` characters. */
const inPieces = (text, size) =>
  Array.from({ length: Math.ceil(text.length / size) }, (_, index) =>
    text.slice(index * size, (index + 1) * size),
  );
const forSnapshot = ({ blocks, sources }) => ({
  blocks,
  sources: sources.map(({ hidden, ...source }) => ({
    ...source,
    hiddenLength: hidden?.length,
  })),
});
/** The text of an answer without links, which can arrive after it. */
const textOf = (value) => {
  if (Array.isArray(value)) return value.map(textOf).join("");
  if (typeof value !== "object" || value === null) return "";
  if (typeof value.latex === "string") return value.latex;
  if (typeof value.text === "string") return value.text;
  return [value.content, value.items, value.head, value.rows]
    .map(textOf)
    .join("");
};

/** An answer with the given markup as its text. */
const answerWith = (text, beside = "") =>
  `<div id="cnt"><div ${marker}><div data-container-id="main-col">${text}</div>${beside}</div></div>`;
const read = async (text, beside) =>
  (await readAll(answerWith(text, beside))).at(-1);
const blocksOf = async (text, beside) => (await read(text, beside))?.blocks;
const paragraph = (...content) => ({ type: "paragraph", content });

function tokenFor(length, fill = 7) {
  const size = length + 62;
  return Buffer.concat([
    Buffer.from([0x08, 0x01, 0x12, size]),
    Buffer.alloc(size, fill),
  ]).toString("base64url");
}
const linkTo = (fill) => `/goto?url=${tokenFor(60, fill)}`;
const escaped = (data) =>
  JSON.stringify(data).replaceAll("&", "&amp;").replaceAll('"', "&quot;");

describe("google: AI answers", () => {
  for (const name of ["answer-later-table.txt", "answer-later-code.txt"]) {
    test(name, async (t) => {
      const versions = await readAll(
        announcing,
        streamOf(...inPieces(readFixture(name), 900)),
      );
      t.assert.snapshot(forSnapshot(versions.at(-1)));

      // While it is written, text is added at the end and never replaced.
      assert.ok(versions.length > 10);
      let shown = "";
      for (const version of versions) {
        const text = textOf(version.blocks);
        assert.ok(text.startsWith(shown), `${shown.slice(-40)} was replaced`);
        shown = text;
      }
    });
  }

  test("answer-page-formulas.html", async (t) => {
    const page = readFixture("answer-page-formulas.html");
    const cut = page.indexOf(pageEnd);
    const versions = await readAll(
      page.slice(0, cut),
      streamOf(...inPieces(page.slice(cut), 5_000)),
    );
    assert.equal(versions.length, 2);
    const [first, complete] = versions;
    t.assert.snapshot(forSnapshot(complete));

    // The beginning is there with the results.
    assert.ok(textOf(first.blocks).length > 200);
    assert.ok(textOf(complete.blocks).startsWith(textOf(first.blocks)));
    // The same when the browser hands over the page as a whole.
    assert.deepEqual(await readAll(page), [complete]);
  });

  test("a page without an answer has none", async () => {
    assert.equal(
      googleEngine.readAnswer(
        { body: readFixture("web-rust-borrow-checker.html") },
        { session: null, selectors },
      ),
      undefined,
    );
    // Announced, but the browser could not follow it.
    assert.deepEqual(await readAll(announcing), []);
    // Google decided against one, or changed everything about it.
    for (const text of [
      "",
      "0;0;",
      "<html>unusual traffic</html>",
      "zz;zz",
      "ffffffffff;x",
      `0;5;hello`,
    ])
      assert.deepEqual(await readAll(announcing, streamOf(text)), [], text);
    assert.deepEqual(await readAll(answerWith("<div>  </div>")), []);
    assert.deepEqual(await readAll(`<div ${marker}><p>x</p></div>`), []);
  });

  test("what has arrived is kept when the connection breaks", async () => {
    const body = answerWith("<p>Beginning</p>");
    const seen = [];
    await assert.rejects(async () => {
      for await (const version of googleEngine.readAnswer(
        { body, more: streamOf("<scr", new Error("gone")) },
        { session: null, selectors },
      ))
        seen.push(version);
    }, /gone/u);
    assert.deepEqual(
      seen.map(({ blocks }) => textOf(blocks)),
      ["Beginning"],
    );
  });
});

describe("google: putting an answer together", () => {
  const frame = (...parts) =>
    parts.map((part) => `${part.length.toString(16)};${part}`).join("");

  test("scripts of the page fill the places they name", () => {
    const page = [
      `<p>before</p><div ${marker}><i id="a"></i><i class="x" id="b"></i></div>`,
      "<script>jsl.dh('a','\\x3cb id\\x3d\\x22c\\x22\\x3e\\u00fc\\x3c/b\\x3e');</script>",
      "<script>(function(){x({id:'b'},function(){jsl.dh(this.id,'it\\'s\\n\\\\2')})})</script>",
      "<script>jsl.dh('c','nested');jsl.dh('b-unknown','x')</script>",
      "<script>jsl.dh('a','cut off \\x3",
    ].join("");
    const markup = completePageAnswer(page, marker);
    assert.ok(markup.startsWith(`<div ${marker}>`));
    assert.match(markup, /<i id="a"><b id="c">nestedü<\/b><\/i>/u);
    assert.match(markup, /<i class="x" id="b">it's\n\\2<\/i>/u);
    assert.equal(completePageAnswer("<p>none</p>", marker), undefined);
  });

  test("pieces that contain each other do not go on for ever", () => {
    const twice = (id) => `<i id="${id}"></i><i id="${id}"></i>`;
    const stream = createAnswerStream();
    stream.add(frame("", `<div ${marker}>`));
    for (const id of ["a", "b", "c"]) stream.add(frame("placeholder", id));
    for (const id of ["a", "b", "c"])
      stream.add(
        frame(
          "write_to_target_document",
          id,
          "",
          `[${id}]${twice("a")}${twice("b")}${twice("c")}`,
        ),
      );
    const markup = stream.read(marker);
    for (const id of ["a", "b", "c"])
      assert.equal(markup.split(`[${id}]`).length, 2);
  });

  test("a stream is read however it is cut", () => {
    const text = frame(
      ...["unknown", "[1,2]"],
      ...["", `<p>other</p><div ${marker}>`],
      ...["placeholder", "p1"],
      ...["write_to_target_document", "p1"],
      ...["", "ä;3;"],
      ...["write_to_target_document", "default"],
      ...["", "</div>"],
    );
    for (const size of [1, 2, 7, text.length]) {
      const stream = createAnswerStream();
      assert.equal(stream.read(marker), undefined);
      for (const piece of inPieces(text, size)) stream.add(piece);
      assert.equal(
        stream.read(marker),
        `<div ${marker}><div style="display: contents" id="p1">ä;3;</div></div>`,
      );
    }
  });
});

describe("google: the text of an answer", () => {
  test("only what a visitor of Google sees is part of it", async () => {
    for (const hidden of [
      "<script>x()</script>",
      "<style>p{}</style>",
      "<button>Copy</button>",
      '<div role="button">Show more</div>',
      '<div role="dialog">Rate this</div>',
      '<div style="color:red; display : none">Error</div>',
      "<div hidden>x</div>",
      '<div aria-hidden="true">x</div>',
      "<div data-ignore-copy><a href='https://v.test/'>A video</a></div>",
      "<span data-rfsp>Highlight start</span>",
      '<div class="AHmQrc">Would you like to know more?</div>',
      "<div data-animation-atomic>1.07 USD<button>Swap</button></div>",
      "<img alt='x' src='https://i.test/'>",
      "<!-- comment -->",
    ])
      assert.deepEqual(
        await blocksOf(`<p>One</p>${hidden}<p>Two</p>`),
        [paragraph({ text: "One" }), paragraph({ text: "Two" })],
        hidden,
      );

    // A term that explains itself on click is part of the sentence.
    assert.deepEqual(
      await blocksOf('<p>The <span role="button">mitosis</span> phase</p>'),
      [paragraph({ text: "The mitosis phase" })],
    );
  });

  test("a program that Google wrote for it is left out with its caption", async () => {
    assert.deepEqual(
      await blocksOf(
        '<p>One</p><p>Move the slider:</p><div aria-busy="true">Loading</div><p>Two</p>',
      ),
      [paragraph({ text: "One" }), paragraph({ text: "Two" })],
    );
  });

  test("formats are kept, everything else about the markup is not", async () => {
    assert.deepEqual(
      await blocksOf(
        `<div onclick="x()"><span style="color:red">A <b>bold</b><strong> claim</strong>,
          <em>so to <code>speak</code></em>\u200b <mark>marked</mark></span><br>end </div>`,
      ),
      [
        paragraph(
          { text: "A " },
          { text: "bold claim", bold: true },
          { text: ", " },
          { text: "so to ", italic: true },
          { text: "speak", italic: true, code: true },
          { text: " " },
          { text: "marked", mark: true },
          { text: " end" },
        ),
      ],
    );
  });

  test("headings, nested lists, tables and code become blocks", async () => {
    assert.deepEqual(
      await blocksOf(`
        <div role="heading" aria-level="2">Big</div>
        <div role="heading" aria-level="4">Small</div>
        <ol><li>One<ul><li>Inner</li><li> </li></ul></li><li><p>Two</p><p>More</p></li></ol>
        <table><tr><th>Name</th><th>Size</th></tr><tr><td><b>A</b></td><td></td></tr></table>
        <table><tr><td>x</td></tr></table>
        <div class="aiModeUiCodeBlock__Container"><div>python</div><pre><code>
if a:
    b()
</code></pre><button>Copy</button></div>
        <pre>plain  text</pre>`),
      [
        { type: "heading", level: 3, content: [{ text: "Big" }] },
        { type: "heading", level: 4, content: [{ text: "Small" }] },
        {
          type: "list",
          ordered: true,
          items: [
            [
              paragraph({ text: "One" }),
              {
                type: "list",
                ordered: false,
                items: [[paragraph({ text: "Inner" })]],
              },
            ],
            [paragraph({ text: "Two" }), paragraph({ text: "More" })],
          ],
        },
        {
          type: "table",
          head: [[{ text: "Name" }], [{ text: "Size" }]],
          rows: [[[{ text: "A", bold: true }], []]],
        },
        { type: "table", head: [], rows: [[[{ text: "x" }]]] },
        { type: "code", language: "python", text: "if a:\n    b()" },
        { type: "code", text: "plain  text" },
      ],
    );
  });

  test("a word comes with its sound, if there is one", async () => {
    const word = (sound) =>
      `<div class="ZZKfne"><div><audio preload="auto">${sound}</audio><button aria-label="Listen"><span role="tooltip">Listen</span></button></div><div class="NX85qc"><div class="st0Ipe">ubiquitous</div><div class="ohUzqc">/yo\u035Eoˈbikwədəs/</div></div></div><p>It is an adjective.</p>`;
    const spoken = {
      type: "word",
      text: "ubiquitous",
      phonetic: "/yo\u035Eoˈbikwədəs/",
    };
    const after = paragraph({ text: "It is an adjective." });
    assert.deepEqual(
      await blocksOf(
        word(
          '<source src="//ssl.gstatic.com/dictionary/static/sounds/20250617/ubiquitous--_us_2.mp3">',
        ),
      ),
      [
        { ...spoken, sound: "/api/sound?word=20250617%2Fubiquitous--_us_2" },
        after,
      ],
    );
    assert.deepEqual(await blocksOf(word("")), [spoken, after]);
    assert.deepEqual(
      await blocksOf(word('<source src="https://example.com/a.mp3">')),
      [spoken, after],
    );
  });

  test("an endless answer is cut off", async () => {
    const many = await blocksOf("<p>word</p>".repeat(5_000));
    assert.equal(many.length, 200);
    const long = await blocksOf(`<p>${"word ".repeat(2_000)}</p>`.repeat(50));
    assert.ok(textOf(long).length < 45_000);
  });
});

describe("google: the sources of an answer", () => {
  const citation = "11111111-2222-3333-4444-555555555555";
  const badge = `<span data-suuid="x|${citation}-|y">Example +1</span>`;
  const icon = (site) =>
    `https://encrypted-tbn0.gstatic.com/faviconV2?url=${site}&client=AIM`;
  const comment = (data) => `<!--Sv6Kpe${escaped(data)}-->`;
  const source = (title, site, link, name) => [
    title,
    "A long excerpt that is not needed.",
    icon(site),
    site,
    name ? [name] : null,
    link,
  ];

  test("a badge names every source of its statement", async () => {
    const { blocks, sources } = await read(
      `<p>True${badge}, too</p>`,
      comment([
        [
          citation,
          [
            source('Rock & "Roll"', "https://a.test", linkTo(1), "A Site"),
            source("Gov", "https://b.test", linkTo(2), "Weather (.gov)"),
            source("Open", "https://c.test", "https://c.test/page"),
            // The same page again, and one without a usable link.
            source('Rock & "Roll"', "https://a.test", linkTo(1), "A Site"),
            source("Broken", "https://d.test", "javascript:alert(1)"),
          ],
        ],
      ]),
    );
    assert.deepEqual(blocks, [
      paragraph({ text: "True" }, { cites: [0, 1, 2] }, { text: ", too" }),
    ]);
    assert.deepEqual(
      sources.map(({ hidden, ...known }) => [known, hidden?.length]),
      [
        [
          {
            title: 'Rock & "Roll"',
            url: "https://a.test/",
            source: "A Site",
          },
          60,
        ],
        [{ title: "Gov", url: "https://b.test/", source: "Weather" }, 60],
        [{ title: "Open", url: "https://c.test/page" }, undefined],
      ],
    );
  });

  test("until the title of a source arrives its name stands in", async () => {
    const early = comment([
      citation,
      null,
      null,
      0,
      icon("https://a.test"),
      "A Site",
      2,
      linkTo(1),
    ]);
    const late = comment([
      citation,
      [source("The real title", "https://a.test", linkTo(1))],
    ]);
    const titles = async (beside) =>
      (await read(`<p>True${badge}</p>`, beside)).sources.map(
        ({ title }) => title,
      );
    assert.deepEqual(await titles(early), ["A Site"]);
    assert.deepEqual(await titles(early + late), ["The real title"]);
    // Without any source the badge is left out.
    assert.deepEqual(await blocksOf(`<p>True${badge}</p>`), [
      paragraph({ text: "True" }),
    ]);
  });

  test("a link in the text leads to a source as well", async () => {
    const site = comment(icon("https://a.test")).replace(/=/gu, "\\u003d");
    const { blocks, sources } = await read(
      `<p>See <span><a href="${linkTo(3)}">the <b>guide</b></a>${site}</span>, <a href="https://b.test/x">this</a> or <a href="/search?q=more">more</a></p>`,
    );
    assert.deepEqual(blocks, [
      paragraph(
        { text: "See " },
        { text: "the ", link: 0 },
        { text: "guide", bold: true, link: 0 },
        { text: ", " },
        { text: "this", link: 1 },
        { text: " or more" },
      ),
    ]);
    assert.deepEqual(
      sources.map(({ title, url }) => [title, url]),
      [
        ["the guide", "https://a.test/"],
        ["this", "https://b.test/x"],
      ],
    );
  });

  test("the text of a link is not repeated once the link is there", async () => {
    const place = '<span id="pl-1">the guide</span>';
    assert.deepEqual(await blocksOf(`<p>See ${place}</p>`), [
      paragraph({ text: "See the guide" }),
    ]);
    assert.deepEqual(
      await blocksOf(
        `<p>See ${place}<span><a href="https://a.test/">the guide</a></span></p>`,
      ),
      [paragraph({ text: "See " }, { text: "the guide", link: 0 })],
    );
  });
});

describe("google: formulas", () => {
  test("LaTeX becomes MathML that a browser can lay out", () => {
    assert.deepEqual(readFormula(String.raw`\frac{1}{x^2}`), [
      [
        "mfrac",
        {},
        ["mn", {}, "1"],
        ["msup", {}, ["mi", {}, "x"], ["mn", {}, "2"]],
      ],
    ]);
  });

  test("only elements and attributes of formulas get through", () => {
    const allowed = /^m[a-z]+$/u;
    const check = (node) => {
      if (typeof node === "string") return;
      const [tag, attributes, ...content] = node;
      assert.match(tag, allowed);
      for (const name of Object.keys(attributes))
        assert.doesNotMatch(name, /^on|style|class|href|src|id$/u);
      content.forEach(check);
    };
    for (const latex of [
      String.raw`\sum_{i=1}^{n} \sqrt[3]{i} \cdot \vec{v}`,
      String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}`,
      String.raw`\text{if } x < 3 \color{red}{y} \mathbb{R}`,
    ]) {
      const formula = readFormula(latex);
      assert.ok(formula?.length, latex);
      formula.forEach(check);
    }
  });

  test("anything else is shown as it was written", async () => {
    for (const latex of [
      "",
      String.raw`\unknowncommand{x}`,
      String.raw`\frac{1`,
      String.raw`\href{javascript:alert(1)}{x}`,
      String.raw`\def\a{\a\a}\a`,
      "x".repeat(2_001),
    ])
      assert.equal(readFormula(latex), undefined, latex.slice(0, 40));

    const math = (latex, type) =>
      `<p><span data-xpm-math-type="${type}"><img data-xpm-latex="${latex}"></span></p>`;
    assert.deepEqual(await blocksOf(math(String.raw`\oops`, "inline")), [
      paragraph({ text: String.raw`\oops`, code: true }),
    ]);
    const [{ content }] = await blocksOf(math("x", "block"));
    assert.deepEqual(content, [
      { math: [["mi", {}, "x"]], latex: "x", block: true },
    ]);
  });
});
