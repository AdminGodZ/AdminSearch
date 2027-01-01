import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";

const root = new URL("../src/", import.meta.url);
let cookie;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/headers")
      return { shortCircuit: true, url: "stub:next-headers" };
    if (specifier.startsWith("@/"))
      return next(new URL(`${specifier.slice(2)}.ts`, root).href, context);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url !== "stub:next-headers") return next(url, context);
    return {
      shortCircuit: true,
      format: "module",
      source:
        "export const cookies = async () => ({ get: (name) => globalThis.__cookie?.(name) });",
    };
  },
});
globalThis.__cookie = (name) =>
  cookie && name === "adminsearch-settings" ? { value: cookie } : undefined;
delete process.env.RATE_LIMIT_REDIS_URL;

const { LiveAnswer } = await import("../src/server/engines/live-answer.ts");
const { findAiAnswer, shareAiAnswer, streamAiAnswer } = await import(
  "../src/features/search/server/ai-answer.ts"
);
const { GET } = await import("../src/app/api/answer/route.ts");
const {
  answerToText,
  endAiAnswer,
  estimateLines,
  followAiAnswer,
  groupMarks,
  isAiAnswer,
  isFinalAnswer,
} = await import("../src/features/search/lib/ai-answer.ts");
const { isInfoBox } = await import("../src/features/search/lib/extras.ts");

const paragraph = (...content) => ({ type: "paragraph", content });
const version = (text, sources = []) => ({
  blocks: text ? [paragraph({ text })] : [],
  sources,
});
/** Versions of an answer that arrive when told to. */
function written() {
  const steps = [];
  let wake = Promise.withResolvers();
  const push = (step) => {
    steps.push(step);
    wake.resolve();
    wake = Promise.withResolvers();
    return new Promise((resolve) => setImmediate(resolve));
  };
  return {
    write: (text, sources) => push({ value: version(text, sources) }),
    end: () => push({ done: true }),
    fail: () => push({ error: new Error("gone") }),
    async *[Symbol.asyncIterator]() {
      for (;;) {
        while (!steps.length) await wake.promise;
        const { value, done, error } = steps.shift();
        if (error) throw error;
        if (done) return;
        yield value;
      }
    },
  };
}
const linesOf = async (stream) => {
  const text = await new Response(stream).text();
  assert.ok(text.endsWith("\n"));
  return text.trimEnd().split("\n").map(JSON.parse);
};
const textOf = ({ blocks }) => blocks[0]?.content[0].text ?? "";

test("a mark goes on through text of other formats, up to what is not marked", () => {
  const content = [
    { text: "He is a " },
    { text: "villain from ", mark: true },
    { text: "The Fantastic Four", mark: true, italic: true },
    { text: " #5", mark: true, link: 0 },
    { cites: [0] },
    { text: "He rules " },
    { text: "Latveria", mark: true },
  ];

  assert.deepEqual(
    groupMarks(content).map(({ isMarked, spans, start }) => [
      isMarked,
      start,
      spans.length,
    ]),
    [
      [false, 0, 1],
      [true, 1, 3],
      [false, 4, 2],
      [true, 6, 1],
    ],
  );
  assert.deepEqual(
    groupMarks(content).flatMap(({ spans }) => spans),
    content,
  );
  assert.deepEqual(groupMarks([]), []);
});

describe("an answer while it is written", () => {
  test("goes from waiting over writing to done", async () => {
    const answer = new LiveAnswer();
    const google = written();
    assert.equal(answer.state, "waiting");
    const changed = answer.changed();
    const following = answer.follow(google);
    await changed;
    assert.equal(answer.state, "writing");
    await google.write("One");
    assert.equal(textOf(answer.read()), "One");
    await google.write("One two");
    assert.equal(answer.isFinal, false);
    await google.end();
    await following;
    assert.equal(answer.state, "done");
    assert.equal(textOf(answer.read()), "One two");
    // Whoever waits now is not kept waiting.
    await answer.changed();
    answer.finish("incomplete");
    assert.equal(answer.state, "done");
  });

  test("keeps what there is when it breaks off", async () => {
    for (const [text, state] of [
      ["One", "incomplete"],
      ["", "none"],
    ]) {
      const answer = new LiveAnswer();
      const google = written();
      const following = answer.follow(google);
      await google.write(text);
      await google.fail();
      await following;
      assert.equal(answer.state, state);
      assert.equal(textOf(answer.read()), text);
    }
  });

  test("learns addresses that Google hides from the other engines", async () => {
    const url = "https://blog.example.org/2026/03/sourdough-starter/";
    const source = {
      title: "Beginner sourdough starter",
      url: "https://blog.example.org/",
      hidden: { link: "https://www.google.com/goto?url=x", length: url.length },
    };
    const answer = new LiveAnswer();
    const google = written();
    answer.follow(google);
    await google.write("Mix flour", [source]);
    assert.equal(answer.read().sources[0].hidden, source.hidden);
    answer.know([{ title: "Beginner sourdough starter recipe", url }]);
    assert.deepEqual(answer.read().sources, [
      { title: "Beginner sourdough starter", url },
    ]);
  });
});

describe("an answer on its way to the browser", () => {
  test("starts with the search and is followed by its id", async () => {
    const answer = new LiveAnswer();
    const google = written();
    answer.follow(google);
    await google.write("One", [
      {
        title: "Open",
        url: "https://a.test/?utm_source=x&id=1",
        source: "A Site",
      },
      {
        title: "Hidden",
        url: "https://b.test/",
        hidden: { link: "https://www.google.com/goto?url=x", length: 60 },
      },
    ]);
    const shared = shareAiAnswer(answer, true);
    assert.equal(shared.state, "writing");
    assert.match(shared.id, /^[\da-f-]{36}$/u);
    const [open, hidden] = shared.sources;
    assert.deepEqual(open, {
      title: "Open",
      url: "https://a.test/?id=1",
      site: "A Site",
    });
    assert.equal(hidden.url, "https://b.test/");
    assert.match(hidden.openUrl, /^\/api\/open\?r=/u);
    assert.equal(hidden.hidden, undefined);
    assert.ok(isAiAnswer(shared));
    assert.equal(findAiAnswer(shared.id), answer);

    const lines = linesOf(streamAiAnswer(answer, { cleanTracking: false }));
    await google.write("One two");
    await google.write("One two three");
    await google.end();
    const versions = await lines;
    assert.equal(versions.at(-1).state, "done");
    assert.equal(textOf(versions.at(-1)), "One two three");
    assert.ok(versions.length <= 3, "changes in quick succession are joined");
    assert.ok(versions.every(isAiAnswer));
  });

  test("is not announced when there is none, nor kept when it is complete", async () => {
    const none = new LiveAnswer();
    none.finish("none");
    assert.equal(shareAiAnswer(none, false), undefined);
    assert.equal(shareAiAnswer(undefined, false), undefined);

    const complete = new LiveAnswer();
    const google = written();
    complete.follow(google);
    await google.write("All of it");
    await google.end();
    const shared = shareAiAnswer(complete, false);
    assert.equal(shared.state, "done");
    assert.equal(findAiAnswer(shared.id), undefined);
  });

  test("a search without an answer says so once that is known", async () => {
    const answer = new LiveAnswer();
    const shared = shareAiAnswer(answer, false);
    assert.equal(shared.state, "waiting");
    const lines = linesOf(streamAiAnswer(answer, { cleanTracking: false }));
    await new Promise((resolve) => setImmediate(resolve));
    answer.finish("none");
    assert.deepEqual(
      (await lines).map(({ state }) => state),
      ["waiting", "none"],
    );
  });

  test("a visitor who leaves does not end it for others", async () => {
    const answer = new LiveAnswer();
    const google = written();
    const following = answer.follow(google);
    const reader = streamAiAnswer(answer, { cleanTracking: false }).getReader();
    await reader.read();
    await reader.cancel();
    await google.write("One");
    await google.end();
    await following;
    assert.equal(answer.state, "done");
  });
});

describe("an info box and cards that missed the search", () => {
  const infoBox = {
    title: "Rex",
    facts: [{ label: "Height", value: [{ text: "4 m" }] }],
    scores: [],
    links: [],
    lists: [],
    offers: [],
    posts: [],
    quotes: [],
    profiles: [],
    source: {
      site: "Encyclopedia",
      result: {
        title: "Rex the dinosaur",
        url: "https://a.test/",
        hidden: { link: "https://www.google.com/goto?url=x", length: 19 },
      },
    },
  };
  const card = { kind: "clock", zone: "Asia/Tokyo", place: "Tokyo" };
  const page = { title: "Rex the dinosaur", url: "https://a.test/rex1" };

  test("come with the answer, once and to whoever wants it", async () => {
    const answer = new LiveAnswer();
    const google = written();
    const streams = [true, false].map((withExtras) =>
      linesOf(streamAiAnswer(answer, { cleanTracking: false, withExtras })),
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(answer.readExtras(), undefined);
    answer.know([page]);
    answer.addExtras({ area: {}, infoBox, cards: [card] });
    assert.deepEqual(answer.readExtras().area, {});
    answer.follow(google);
    await google.write("One");
    await new Promise((resolve) => setTimeout(resolve, 250));
    await google.write("One two");
    await google.end();
    const [wanted, unwanted] = await Promise.all(streams);

    assert.ok(wanted.length > 2);
    assert.equal(wanted[0].cards, undefined);
    assert.deepEqual(
      wanted.flatMap(({ cards }) => cards ?? []),
      [card],
    );
    const boxes = wanted.flatMap(({ infoboxes }) => infoboxes ?? []);
    assert.equal(boxes.length, 1);
    assert.ok(isInfoBox(boxes[0]));
    // The other engines knew the address.
    assert.deepEqual(boxes[0].source, { site: "Encyclopedia", url: page.url });
    assert.ok(unwanted.every(({ cards, infoboxes }) => !cards && !infoboxes));
  });

  test("come with the news that there is no answer", async () => {
    const answer = new LiveAnswer();
    const { id } = shareAiAnswer(answer, false);
    answer.addExtras({ infoBox, cards: [card] });
    answer.finish("none");
    const ask = async (query) =>
      linesOf(
        (await GET(new Request(`http://search.test/api/answer?${query}`))).body,
      );
    const [only, ...others] = await ask(`id=${id}&extras=1`);
    assert.equal(others.length, 0);
    assert.equal(only.state, "none");
    assert.equal(only.infoboxes[0].title, "Rex");
    assert.deepEqual(only.cards, [card]);
    assert.equal((await ask(`id=${id}`))[0].infoboxes, undefined);
  });

  test("are told apart from the answer in the browser", async (t) => {
    const state = { id: "a", state: "writing", blocks: [], sources: [] };
    const extras = {
      area: { name: "Bern" },
      cards: [card],
      infoboxes: [
        {
          title: "Rex",
          links: [],
          lists: [],
          facts: [],
          offers: [],
          scores: [],
          posts: [],
          profiles: [],
        },
      ],
    };
    const asked = [];
    t.mock.method(globalThis, "fetch", async (url) => {
      asked.push(url);
      return new Response(
        [state, { ...state, ...extras }, { ...state, state: "done" }]
          .map((line) => `${JSON.stringify(line)}\n`)
          .join(""),
      );
    });
    const { signal } = new AbortController();
    const answers = [];
    const others = [];
    // They count even if a newer state of the answer arrives with it.
    await followAiAnswer("a", {
      onChange: (answer) => answers.push(answer),
      onExtras: (value) => others.push(value),
      signal,
    });
    assert.deepEqual(answers, [{ ...state, state: "done" }]);
    assert.deepEqual(others, [extras]);
    assert.deepEqual(asked, ["/api/answer?id=a&extras=1"]);
  });
});

describe("/api/answer", () => {
  const ask = (id) => GET(new Request(`http://search.test/api/answer${id}`));

  test("streams an answer to whoever knows its id", async () => {
    const answer = new LiveAnswer();
    const google = written();
    answer.follow(google);
    await google.write("One", [
      { title: "A", url: "https://a.test/?utm_source=x" },
    ]);
    const { id } = shareAiAnswer(answer, false);
    await google.end();

    const response = await ask(`?id=${id}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /ndjson/u);
    assert.equal(
      response.headers.get("cache-control"),
      "private, no-store, no-transform",
    );
    const [only] = await linesOf(response.body);
    assert.equal(only.state, "done");
    assert.equal(only.sources[0].url, "https://a.test/?utm_source=x");

    cookie = encodeURIComponent(
      JSON.stringify({ version: 7, settings: { trackerCleaner: true } }),
    );
    const [cleaned] = await linesOf((await ask(`?id=${id}`)).body);
    cookie = undefined;
    assert.equal(cleaned.sources[0].url, "https://a.test/");
  });

  test("knows no other answers", async () => {
    for (const id of ["", "?id=", "?id=00000000-0000-4000-8000-000000000000"]) {
      const response = await ask(id);
      assert.equal(response.status, 404);
      assert.equal(await response.text(), "");
    }
  });
});

describe("an answer in the browser", () => {
  const stored = (overrides) => ({
    id: "a",
    state: "done",
    blocks: [paragraph({ text: "One" })],
    sources: [{ title: "A", url: "https://a.test/" }],
    ...overrides,
  });

  test("every state is reported however the stream is cut", async (t) => {
    const states = [
      stored({ state: "waiting", blocks: [] }),
      stored({ state: "writing", blocks: [paragraph({ text: "Zürich" })] }),
      stored(),
    ];
    const bytes = new TextEncoder().encode(
      states.map((state) => `${JSON.stringify(state)}\n`).join(""),
    );
    let size;
    const asked = [];
    t.mock.method(globalThis, "fetch", async (url) => {
      asked.push(url);
      return new Response(
        new ReadableStream({
          start(controller) {
            for (let at = 0; at < bytes.length; at += size)
              controller.enqueue(bytes.slice(at, at + size));
            controller.close();
          },
        }),
      );
    });
    const { signal } = new AbortController();
    for (size of [1, 50]) {
      const seen = [];
      await followAiAnswer("a b", {
        onChange: (answer) => seen.push(answer),
        signal,
      });
      assert.deepEqual(seen, states);
    }
    assert.equal(asked[0], "/api/answer?id=a+b");

    // Only the newest one counts when several arrive together.
    size = bytes.length;
    const seen = [];
    await followAiAnswer("a", {
      onChange: (answer) => seen.push(answer),
      signal,
    });
    assert.deepEqual(seen, states.slice(-1));
  });

  test("an answer that is gone reports nothing", async (t) => {
    t.mock.method(
      globalThis,
      "fetch",
      async () => new Response(null, { status: 404 }),
    );
    const fail = () => assert.fail("there is nothing to report");
    await followAiAnswer("a", {
      onChange: fail,
      onExtras: fail,
      signal: new AbortController().signal,
    });
  });

  test("a connection that ends early ends the answer", () => {
    const ended = (state, blocks) => endAiAnswer(stored({ state, blocks }));
    const some = [paragraph({ text: "One" })];
    assert.equal(ended("waiting", []).state, "none");
    assert.equal(ended("writing", []).state, "none");
    assert.equal(ended("writing", some).state, "incomplete");
    assert.equal(ended("done", some).state, "done");
    assert.ok(isFinalAnswer(ended("writing", some)));
  });

  test("stored data is only an answer with the right shape and safe links", () => {
    assert.ok(isAiAnswer(stored()));
    const source = (change) => ({
      sources: [{ title: "A", url: "https://a.test/", ...change }],
    });
    assert.ok(isAiAnswer(stored(source({ openUrl: "/api/open?r=x.y" }))));
    for (const broken of [
      { id: 1 },
      { state: "other" },
      { blocks: null },
      { sources: undefined },
      { sources: [null] },
      source({ title: 1 }),
      source({ site: {} }),
      source({ url: "javascript:alert(1)" }),
      source({ openUrl: "javascript:alert(1)" }),
      source({ openUrl: "//evil.test/api/open?r=x" }),
    ])
      assert.equal(isAiAnswer(stored(broken)), false, JSON.stringify(broken));
    assert.equal(isAiAnswer(null), false);
  });

  test("copied text keeps lists, tables, code and formulas", () => {
    const blocks = [
      { type: "heading", level: 3, content: [{ text: "Steps" }] },
      {
        type: "list",
        ordered: true,
        items: [
          [
            paragraph({ text: "First " }, { text: "bold", bold: true }),
            {
              type: "list",
              ordered: false,
              items: [[paragraph({ text: "inner" })]],
            },
          ],
          [
            paragraph(
              { text: "Solve " },
              { math: [["mi", {}, "x"]], latex: "x^2" },
              { cites: [0] },
            ),
          ],
        ],
      },
      {
        type: "table",
        head: [[{ text: "Name" }], [{ text: "Size" }]],
        rows: [[[{ text: "A" }], [{ text: "1" }]]],
      },
      { type: "code", language: "python", text: "if a:\n    b()" },
    ];
    assert.equal(
      answerToText(blocks),
      [
        "Steps",
        "",
        "1. First bold",
        "   - inner",
        "2. Solve x^2",
        "",
        "Name\tSize",
        "A\t1",
        "",
        "if a:\n    b()",
      ].join("\n"),
    );
    const lines = estimateLines(blocks);
    assert.ok(lines > 8 && lines < 25, String(lines));
    assert.ok(estimateLines([paragraph({ text: "x".repeat(800) })]) > 9);
  });
});
