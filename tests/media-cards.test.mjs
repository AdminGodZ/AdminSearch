import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";

const root = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    return specifier.startsWith("@/")
      ? next(new URL(`${specifier.slice(2)}.ts`, root).href, context)
      : next(specifier, context);
  },
});

const { googleEngine } = await import("../src/server/engines/google.ts");
const { readGoogleCards } = await import(
  "../src/server/engines/google-cards.ts"
);
const { identifyExtras } = await import(
  "../src/server/engines/hidden-links.ts"
);
const { parseHtml } = await import("../src/server/engines/html.ts");
const { getBundledEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { placeLateCards, spreadCards } = await import(
  "../src/features/search/lib/card-place.ts"
);
const { isAnswerCard } = await import("../src/features/search/lib/extras.ts");
const { describeAge } = await import("../src/features/search/lib/media-age.ts");

// Parts of real pages, captured 2026-12-31 and reduced to two items for each
// block. Pictures, links and the words of private persons are made up.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const selectors = getBundledEngineSelectors("google");

function load(name) {
  return readFileSync(new URL(`media-${name}.html`, fixtures), "utf8");
}

function read(name, edit = (html) => html) {
  const html = edit(load(name));
  return readGoogleCards(parseHtml(html), html, selectors.extra);
}

/** An item without what every one has: pictures and a link. */
function wordsOf({ logo, page, picture, ...item }) {
  const words = { ...item, site: page.site };
  return Object.fromEntries(Object.entries(words).filter(([, word]) => word));
}

describe("google: news, posts and videos", () => {
  test("a badge does not shout", () => {
    const [news] = read("news", (html) =>
      html.replace(/(<div class="[^"]*rbYSKb[^>]*>)/u, "$1<span>LIVE</span>"),
    );
    assert.equal(news.items[0].note, "Live");
  });

  test("the news stand above the results, as on Google", () => {
    const [news, clips] = read("news");
    assert.equal(news.kind, "news");
    assert.equal(news.title, "Top stories");
    assert.equal(news.after, 0);
    assert.deepEqual(news.items.map(wordsOf), [
      {
        title:
          "New Year ceasefire takes effect hours after deadly Russia-Ukraine strikes",
        site: "CNN",
        age: "21 hours ago",
        publishedAt: "2026-12-30T07:26:21.000Z",
      },
      {
        title:
          "Second 48-hour ceasefire between Ukraine and Russia takes effect",
        site: "BBC",
        age: "7 hours ago",
        publishedAt: "2026-12-30T21:03:27.000Z",
      },
    ]);
    // Its title is in an attribute.
    assert.equal(clips.kind, "clips");
    assert.equal(clips.title, "Short videos");
    assert.equal(clips.after, 2);
    assert.deepEqual(wordsOf(clips.items[1]), {
      title:
        "'I haven't noticed a ceasefire': Russian attacks continue in Ukraine",
      site: "Sky News",
      duration: "0:41",
    });
  });

  test("news of a team, what people say, and its own posts", () => {
    const cards = read("team");
    assert.deepEqual(
      cards.map(({ after, kind, title }) => [kind, title, after]),
      [
        ["news", "Top stories", 0],
        ["posts", "What people are saying", 2],
        ["posts", "Latest posts from Los Angeles Lakers", 4],
      ],
    );
    const [news, posts, own] = cards.map(({ items }) => items.map(wordsOf));
    assert.equal(news[1].site, "ESPN");
    assert.equal(news[1].author, undefined);
    // "bleacherreport · Instagram", and what it is known for below.
    assert.equal(posts[0].author, "bleacherreport");
    assert.equal(posts[0].site, "Instagram");
    assert.equal(posts[0].note, "68.6K+ likes");
    assert.equal(posts[0].duration, "0:26");
    assert.match(posts[0].title, /^The moment .* Wizards 👀 \(via /u);
    assert.deepEqual(
      [own[1].author, own[1].site, own[1].note],
      ["Los Angeles Lakers", "YouTube", "290+ views"],
    );
  });

  test("a post with a comment", () => {
    const [{ items }] = read("posts");
    assert.deepEqual(wordsOf(items[0]), {
      title: "What should I read next?",
      site: "Reddit",
      author: "r/classicliterature",
      note: "10+ comments",
      comment: "The other book by the same author is worth reading too.",
      age: "1 day ago",
      publishedAt: "2026-12-29T05:54:02.000Z",
    });
  });

  test("videos and short videos", () => {
    const [clips, videos] = read("videos");
    assert.equal(clips.kind, "clips");
    assert.deepEqual(wordsOf(clips.items[1]), {
      title: "'Happy' Synonyms Improve your English vocabulary .. ...",
      site: "TikTok",
      author: "englishwithregan",
      duration: "0:28",
    });
    assert.equal(videos.kind, "videos");
    assert.equal(videos.title, "Videos");
    assert.deepEqual(wordsOf(videos.items[0]), {
      title: "Synonyms Of Happy, Happy Synonyms Words List, Meaning & ...",
      site: "YouTube",
      author: "English Grammar Here",
      age: "Sep 4, 2024",
      duration: "1:31",
    });
  });

  test("in the language of the search", () => {
    const [news] = read("news-de");
    assert.equal(news.title, "Nachrichten");
    assert.equal(news.after, 1);
    assert.equal(news.items[1].page.site, "finanzen.ch");
    assert.match(news.items[1].age, /^vor \d+ Stunden$/u);
  });

  test("have a picture, the sign of the site and a link", () => {
    for (const name of ["news", "team", "videos", "news-de"]) {
      for (const { items, kind } of read(name)) {
        for (const { logo, page, picture } of items) {
          assert.match(picture, /^(?:data:image\/|\/api\/picture\?)/u);
          assert.ok(page.result.hidden.length > 10);
          // Google shows none for videos, which are almost all on YouTube.
          assert.equal(Boolean(logo), kind !== "videos");
        }
      }
    }
  });

  test("a number for a name is left out", () => {
    const [{ items }] = read("posts", (html) =>
      html.replaceAll("Vintage Paperback Books", "100087191561960"),
    );
    assert.equal(items[1].author, undefined);
    assert.equal(items[1].page.site, "Facebook");
  });

  test("a page that has changed gives no empty box", () => {
    for (const name of ["news", "team", "videos", "posts"]) {
      for (const edit of [
        (html) => html.replaceAll(/n0jPhd|eAaXgc|cHaqb|Yt787/gu, "changed"),
        (html) => html.replaceAll("data-rpos", "data-changed"),
        (html) =>
          html.replaceAll(
            /MgUUmf|sTl1Td|R8BTeb|Sg4azc|E51IV|appd0|xuPcX/gu,
            "changed",
          ),
      ]) {
        assert.deepEqual(read(name, edit), [], name);
      }
    }
  });

  test("the page is read as far as their pictures", () => {
    const { browser } = googleEngine.buildRequest(
      { query: "news", page: 1, safeSearch: 0 },
      { selectors },
    );
    for (const name of ["news", "team", "videos", "posts", "news-de"]) {
      const html = load(name);
      const { until } = browser.further.find(({ marker }) =>
        html.includes(marker),
      );
      assert.equal(until, "google.pmc=", name);
    }
  });

  test("get the address that another engine knows", () => {
    const cards = read("videos");
    const [{ page, title }] = cards[1].items;
    const url = "https://www.youtube.com/watch?v=abcdefghijk";
    assert.equal(page.result.hidden.length, url.length - 3);
    const extras = identifyExtras({ cards }, [{ title, url }]);
    const [first, second] = extras.cards[1].items;
    assert.equal(first.page.result.url, url);
    assert.equal(first.page.result.hidden, undefined);
    assert.ok(second.page.result.hidden);
  });

  test("are cards that can be stored", () => {
    const card = {
      kind: "news",
      items: [{ title: "a", page: { site: "b", url: "https://b.example/" } }],
    };
    assert.ok(isAnswerCard(card));
    for (const change of [
      { picture: "https://b.example/a.png" },
      { logo: "javascript:alert(1)" },
      { page: { site: "b", url: "javascript:alert(1)" } },
      { page: undefined },
    ]) {
      const items = [{ ...card.items[0], ...change }];
      assert.equal(isAnswerCard({ ...card, items }), false);
    }
    assert.equal(isAnswerCard({ kind: "clips" }), false);
  });
});

describe("the place of cards", () => {
  const place = (cards) => cards.map(({ after, kind }) => [kind, after]);

  test("results stand between those that do not answer the search", () => {
    const cards = [
      { kind: "clips", after: 3 },
      { kind: "news", after: 0 },
      { kind: "places", after: 3 },
      { kind: "weather" },
      { kind: "questions", after: 2 },
      { kind: "videos", after: 9 },
    ];
    assert.deepEqual(place(spreadCards(cards)), [
      ["news", 0],
      ["weather", undefined],
      ["questions", 2],
      ["clips", 4],
      // It is an answer, so it stays where Google has it.
      ["places", 3],
      ["videos", 9],
    ]);
  });

  test("late ones do not push away results that are being read", () => {
    const cards = [
      { kind: "news", after: 0 },
      { kind: "events", after: 1 },
      { kind: "weather" },
      { kind: "questions", after: 2 },
      { kind: "posts", after: 8 },
    ];
    assert.deepEqual(place(placeLateCards(cards)), [
      ["weather", undefined],
      ["events", 1],
      ["news", 5],
      ["questions", 7],
      ["posts", 9],
    ]);
  });
});

describe("the age of news", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  const at = (publishedAt, language = "en") =>
    describeAge({ age: "as written", publishedAt }, language, now);

  test("is as of now on the first day", () => {
    assert.equal(at("2026-12-31T11:18:30Z"), "41 minutes ago");
    assert.equal(at("2026-12-31T06:10:00Z"), "5 hours ago");
    assert.equal(at("2026-12-30T13:00:00Z", "de"), "vor 23 Stunden");
  });

  test("is as written after that, or if the time is unknown", () => {
    assert.equal(at("2026-12-30T11:00:00Z"), "as written");
    assert.equal(at("2026-12-31T12:30:00Z"), "as written");
    assert.equal(at(undefined), "as written");
  });
});
