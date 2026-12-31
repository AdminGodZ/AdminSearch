import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, describe, test } from "node:test";

const root = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only")
      return { shortCircuit: true, url: "data:text/javascript,export{}" };
    if (specifier === "@/features/search/server/search-service")
      return {
        shortCircuit: true,
        url: "data:text/javascript,export const executeSearch = (options) => globalThis.executeSearchStub(options)",
      };
    return specifier.startsWith("@/")
      ? next(new URL(`${specifier.slice(2)}.ts`, root).href, context)
      : next(specifier, context);
  },
});

const { readGoogleCards } = await import(
  "../src/server/engines/google-cards.ts"
);
const { parseHtml } = await import("../src/server/engines/html.ts");
const { getBundledEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { answerQuestion } = await import(
  "../src/features/search/server/question-answer.ts"
);
const { placeLateCard } = await import(
  "../src/features/search/lib/card-place.ts"
);
const { isAnswerCard } = await import("../src/features/search/lib/extras.ts");
const {
  addQuestions,
  askQuestion,
  keepQuestionAnswer,
  readQuestionAnswer,
  toPageAnswer,
} = await import("../src/features/search/lib/questions.ts");
const { defaultEngineState, defaultSettingsState } = await import(
  "../src/features/settings/lib/preferences.ts"
);

// Parts of real pages, captured 2026-12-31 and reduced to the questions.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const { extra } = getBundledEngineSelectors("google");

function read(name, edit = (html) => html) {
  const html = edit(readFileSync(new URL(`${name}.html`, fixtures), "utf8"));
  return readGoogleCards(parseHtml(html), html, extra);
}

const page = {
  id: "a",
  kind: "web",
  title: "Metronome",
  url: "https://example.com/metronome",
  snippet: "A metronome is a device.",
};
const aiAnswer = { id: "x", state: "waiting", blocks: [], sources: [] };

describe("google: questions", () => {
  test("what people also ask, and subjects with a question each", () => {
    assert.deepEqual(read("questions"), [
      {
        kind: "questions",
        title: "People also ask",
        questions: [
          { text: "What does metronome mean?" },
          { text: "What is a synonym for metronome?" },
          { text: "What is the purpose of a metronome?" },
          { text: "How do I use a metronome?" },
        ],
        after: 2,
      },
      {
        kind: "questions",
        title: "Things to know",
        questions: [
          { text: "How to pronounce Metronome", topic: "Pronunciation" },
          {
            text: "When was the metronome invented?",
            topic: "Invention Date",
          },
          { text: "Who invented the metronome?", topic: "Inventor" },
          { text: "How does a metronome work?", topic: "How it Works" },
          {
            text: "What are the benefits of using a metronome?",
            topic: "Benefits",
          },
        ],
        after: 3,
      },
    ]);
  });

  test("in the language of the search, where Google has them", () => {
    const [card, ...others] = read("questions-de");
    assert.equal(card.title, "Weitere Fragen");
    assert.equal(card.after, 3);
    assert.equal(card.questions[3].text, "Wann wird es in der Schweiz kälter?");
    assert.deepEqual(others, []);
  });

  test("never above the first results", () => {
    const [card] = read("questions", (html) =>
      html.replaceAll(/<a href="[^"]*"><h3[^>]*>[^<]*<\/h3><\/a>/gu, ""),
    );
    assert.equal(card.after, 2);
  });

  test("a page that has changed gives no empty box", () => {
    assert.deepEqual(
      read("questions", (html) =>
        html
          .replaceAll(/ data-q="[^"]*"/gu, "")
          .replaceAll("VnhmVe", "changed"),
      ),
      [],
    );
    assert.deepEqual(
      read("questions", (html) => html.replaceAll('role="heading"', "")),
      [],
    );
  });

  test("are cards that can be stored", () => {
    for (const card of read("questions")) assert.ok(isAnswerCard(card));
    assert.equal(isAnswerCard({ kind: "questions", title: "a" }), false);
    assert.equal(
      isAnswerCard({ kind: "questions", title: "a", questions: [{}] }),
      false,
    );
  });

  test("do not push away results that are being read", () => {
    const [card] = read("questions");
    assert.equal(placeLateCard(card).after, 5);
    assert.equal(placeLateCard({ ...card, after: 7 }).after, 7);
    const events = { kind: "events", title: "a", events: [], after: 1 };
    assert.equal(placeLateCard(events), events);
  });
});

describe("the answer to a question", () => {
  const found = (payload) => ({
    ok: true,
    status: 200,
    headers: {},
    payload: { results: [], cards: [], ...payload },
  });
  const failed = (status) => ({
    ok: false,
    status,
    headers: {},
    payload: { message: "No" },
  });

  /** Asks with the engines Google and Brave, and what each round returns. */
  async function ask(responses, query = "q=What+is+it%3F", settings = {}) {
    const asked = [];
    globalThis.executeSearchStub = async ({ preferences, searchParams }) => {
      asked.push({
        engines: [...preferences.engines.general],
        settings: preferences.settings,
        query: searchParams.toString(),
      });
      return responses[asked.length - 1];
    };
    const response = await answerQuestion({
      searchParams: new URLSearchParams(query),
      requestHeaders: new Headers(),
      preferences: {
        settings: { ...defaultSettingsState, ...settings },
        engines: {
          ...defaultEngineState,
          general: new Set(["brave", "google"]),
        },
      },
    });
    return { asked, response };
  }

  test("comes from Google alone if it has one", async () => {
    const { asked, response } = await ask([
      found({ aiAnswer, results: [page], cards: read("questions") }),
    ]);
    assert.deepEqual(
      asked.map(({ engines }) => engines),
      [["google"]],
    );
    assert.equal(response.payload.aiAnswer, aiAnswer);
    assert.equal(response.payload.result, page);
    // Subjects lose their name, which only makes sense next to the others.
    assert.equal(response.payload.questions.length, 9);
    assert.deepEqual(response.payload.questions[4], {
      text: "How to pronounce Metronome",
    });
  });

  test("comes from the others if Google has none or fails", async () => {
    for (const first of [found({}), failed(503)]) {
      const { asked, response } = await ask([
        first,
        found({ results: [{ ...page, snippet: "" }, page] }),
      ]);
      assert.deepEqual(
        asked.map(({ engines }) => engines),
        [["google"], ["brave"]],
      );
      // The first page that says something.
      assert.equal(response.payload.result, page);
      assert.equal(response.payload.aiAnswer, undefined);
    }
  });

  test("is not searched for again after too many searches", async () => {
    const { asked, response } = await ask([failed(429)]);
    assert.equal(asked.length, 1);
    assert.equal(response.status, 429);
    assert.deepEqual(response.payload, { message: "No" });
  });

  test("keeps the language and SafeSearch, and nothing else", async () => {
    const { asked } = await ask(
      [found({ results: [page] })],
      "q=2+%2B+2&language=de&safeSearch=2&tab=news&timeRange=day&page=3",
    );
    assert.equal(asked[0].query, "q=2+%2B+2&language=de&safeSearch=2");
    // A question is never a command, such as a calculation.
    assert.equal(asked[0].settings.calculator, false);
    assert.equal(asked[0].settings.selfInfo, false);

    const { asked: byDefault } = await ask(
      [found({ results: [page] })],
      undefined,
      { safeSearch: "1", defaultTab: "news" },
    );
    assert.equal(
      byDefault[0].query,
      new URLSearchParams({ q: "What is it?", safeSearch: "1" }).toString(),
    );
  });

  test("can be a page instead of a text by an AI", () => {
    assert.deepEqual(toPageAnswer(page), {
      id: "a",
      state: "done",
      blocks: [
        { type: "paragraph", content: [{ text: "A metronome is a device." }] },
      ],
      sources: [page],
    });
    assert.deepEqual(toPageAnswer({ ...page, snippet: undefined }).blocks, []);
  });

  test("is kept for the next time, the last ones only", () => {
    const answer = { questions: [] };
    for (let index = 0; index < 60; index += 1) {
      keepQuestionAnswer(`q=${index}`, answer);
      keepQuestionAnswer("q=first", answer);
    }
    assert.equal(readQuestionAnswer("q=0"), undefined);
    assert.equal(readQuestionAnswer("q=59"), answer);
    assert.equal(readQuestionAnswer("q=first"), answer);
  });

  test("brings two more questions, up to twelve", () => {
    const text = (...texts) => texts.map((text) => ({ text }));
    assert.deepEqual(
      addQuestions(text("a?", "b?"), text("B?", "c?", "d?", "e?")),
      text("a?", "b?", "c?", "d?"),
    );
    const many = text(..."abcdefghijk");
    assert.equal(addQuestions(many, text("x", "y", "z")).length, 12);
  });

  describe("in the browser", () => {
    const { fetch } = globalThis;
    afterEach(() => {
      globalThis.fetch = fetch;
    });
    const { signal } = new AbortController();

    test("an error has the words of the server, if any", async () => {
      globalThis.fetch = async () =>
        Response.json({ message: "Too many" }, { status: 429 });
      await assert.rejects(askQuestion("q=a", signal), { message: "Too many" });
      globalThis.fetch = async () => new Response("<html>", { status: 502 });
      await assert.rejects(askQuestion("q=a", signal), { message: "" });
    });

    test("is asked for with the parameters of the search", async () => {
      let address;
      globalThis.fetch = async (url) => {
        address = url;
        return Response.json({ questions: [] });
      };
      assert.deepEqual(await askQuestion("q=a&language=de", signal), {
        questions: [],
      });
      assert.equal(address, "/api/question?q=a&language=de");
    });
  });
});
