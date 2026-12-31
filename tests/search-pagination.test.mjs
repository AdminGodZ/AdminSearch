import assert from "node:assert/strict";
import test from "node:test";

import {
  consumeResultPage,
  createPaginationState,
  isPaginationState,
} from "../src/features/search/server/search-pagination.ts";

function createResults(start, count) {
  return Array.from({ length: count }, (_, index) => ({
    title: `Result ${start + index}`,
    url: `https://example.test/${start + index}`,
  }));
}

function resultNumbers(results) {
  return results.map((result) => Number(new URL(result.url).pathname.slice(1)));
}

test("continuation pagination never refetches previously consumed upstream pages", async () => {
  const fetchedPages = [];
  const fetchPage = async (page) => {
    fetchedPages.push(page);

    return {
      results: createResults((page - 1) * 20 + 1, 20),
    };
  };

  const first = await consumeResultPage({
    fetchPage,
    maxUpstreamPages: 12,
    resultsPerPage: 20,
    state: createPaginationState(),
  });

  assert.deepEqual(
    resultNumbers(first.results),
    createResults(1, 20).map((_, i) => i + 1),
  );
  assert.deepEqual(fetchedPages, [1]);
  assert.equal(first.hasMore, true);

  const second = await consumeResultPage({
    fetchPage,
    maxUpstreamPages: 12,
    resultsPerPage: 20,
    state: first.state,
  });

  assert.deepEqual(
    resultNumbers(second.results),
    createResults(21, 20).map((_, i) => i + 21),
  );
  assert.deepEqual(fetchedPages, [1, 2]);
  assert.equal(second.hasMore, true);

  await consumeResultPage({
    fetchPage,
    maxUpstreamPages: 12,
    resultsPerPage: 20,
    state: second.state,
  });

  assert.deepEqual(fetchedPages, [1, 2, 3]);
});

test("advancing directly to a later UI page remains linear", async () => {
  const fetchedPages = [];
  const fetchPage = async (page) => {
    fetchedPages.push(page);

    return {
      results: createResults((page - 1) * 10 + 1, 10),
    };
  };
  let state = createPaginationState();
  let page;

  for (let requestedPage = 1; requestedPage <= 3; requestedPage += 1) {
    page = await consumeResultPage({
      fetchPage,
      maxUpstreamPages: 12,
      resultsPerPage: 10,
      state,
    });
    state = page.state;
  }

  assert.deepEqual(
    resultNumbers(page.results),
    createResults(21, 10).map((_, i) => i + 21),
  );
  assert.deepEqual(fetchedPages, [1, 2, 3]);
});

test("consuming a page does not mutate the cursor state used by retries", async () => {
  const initialState = createPaginationState();
  const snapshot = structuredClone(initialState);
  const fetchPage = async (page) => ({
    results: createResults((page - 1) * 20 + 1, 20),
  });

  const firstAttempt = await consumeResultPage({
    fetchPage,
    maxUpstreamPages: 12,
    resultsPerPage: 20,
    state: initialState,
  });
  const retry = await consumeResultPage({
    fetchPage,
    maxUpstreamPages: 12,
    resultsPerPage: 20,
    state: initialState,
  });

  assert.deepEqual(initialState, snapshot);
  assert.deepEqual(retry.results, firstAttempt.results);
  assert.deepEqual(retry.state, firstAttempt.state);
});

test("unresponsive engine metadata is retained when an upstream page is empty", async () => {
  const page = await consumeResultPage({
    fetchPage: async () => ({
      results: [],
      providerFailures: [
        { engine: "duckduckgo", reason: "CAPTCHA" },
        { engine: "brave", reason: "Too many requests" },
      ],
    }),
    maxUpstreamPages: 12,
    resultsPerPage: 20,
    state: createPaginationState(),
  });

  assert.deepEqual(page.results, []);
  assert.deepEqual(page.providerFailures, [
    { engine: "duckduckgo", reason: "CAPTCHA" },
    { engine: "brave", reason: "Too many requests" },
  ]);
  assert.equal(page.hasMore, false);
});

test("duplicate-only upstream pages do not hide unique results on later pages", async () => {
  const fetchedPages = [];
  const pages = new Map([
    [1, createResults(1, 2)],
    [2, [createResults(2, 1)[0], createResults(3, 1)[0]]],
    [3, createResults(1, 2)],
    [4, createResults(4, 2)],
  ]);
  const fetchPage = async (page) => {
    fetchedPages.push(page);

    return {
      results: pages.get(page) ?? [],
    };
  };

  const first = await consumeResultPage({
    fetchPage,
    maxUpstreamPages: 4,
    resultsPerPage: 2,
    state: createPaginationState(),
  });
  const second = await consumeResultPage({
    fetchPage,
    maxUpstreamPages: 4,
    resultsPerPage: 2,
    state: first.state,
  });

  assert.deepEqual(resultNumbers(first.results), [1, 2]);
  assert.deepEqual(resultNumbers(second.results), [3, 4]);
  assert.deepEqual(fetchedPages, [1, 2, 3, 4]);
  assert.equal(second.hasMore, true);
});

test("one-fetch pages retain overflow for video-style continuations", async () => {
  const fetchedPages = [];
  const fetchPage = async (page) => {
    fetchedPages.push(page);

    return {
      results: createResults((page - 1) * 15 + 1, 15),
    };
  };
  const first = await consumeResultPage({
    fetchPage,
    maxPageFetches: 1,
    maxUpstreamPages: 12,
    resultsPerPage: 10,
    state: createPaginationState(),
  });
  const second = await consumeResultPage({
    fetchPage,
    maxPageFetches: 1,
    maxUpstreamPages: 12,
    resultsPerPage: 10,
    state: first.state,
  });

  assert.deepEqual(
    resultNumbers(first.results),
    createResults(1, 10).map((_, i) => i + 1),
  );
  assert.deepEqual(
    resultNumbers(second.results),
    createResults(11, 10).map((_, i) => i + 11),
  );
  assert.deepEqual(fetchedPages, [1, 2]);
  assert.equal(second.hasMore, true);
});

for (const resultsPerPage of [20, 40]) {
  test(`pages 1 through 12 consume each upstream page once at ${resultsPerPage} results per page`, async () => {
    const fetchedPages = [];
    const fetchPage = async (page) => {
      fetchedPages.push(page);

      return {
        results: createResults((page - 1) * resultsPerPage + 1, resultsPerPage),
      };
    };
    let state = createPaginationState();

    for (let clientPage = 1; clientPage <= 12; clientPage += 1) {
      const page = await consumeResultPage({
        fetchPage,
        maxUpstreamPages: 12,
        resultsPerPage,
        state,
      });
      const expectedStart = (clientPage - 1) * resultsPerPage + 1;

      assert.equal(resultNumbers(page.results)[0], expectedStart);
      assert.equal(page.results.length, resultsPerPage);
      assert.equal(page.hasMore, clientPage < 12);
      state = page.state;
    }

    assert.deepEqual(
      fetchedPages,
      Array.from({ length: 12 }, (_, index) => index + 1),
    );
  });
}

test("an exhausted upstream page stops pagination after its results", async () => {
  const fetchedPages = [];
  const fetchPage = async (page) => {
    fetchedPages.push(page);
    return { results: createResults(1, 3), exhausted: true };
  };

  const consumed = await consumeResultPage({
    fetchPage,
    maxUpstreamPages: 12,
    resultsPerPage: 10,
    state: createPaginationState(),
  });

  assert.deepEqual(fetchedPages, [1]);
  assert.equal(consumed.results.length, 3);
  assert.equal(consumed.hasMore, false);
});

test("buffered results from an exhausted page are still served on later pages", async () => {
  const fetchPage = async () => ({
    results: createResults(1, 13),
    exhausted: true,
  });
  const first = await consumeResultPage({
    fetchPage,
    maxUpstreamPages: 12,
    resultsPerPage: 10,
    state: createPaginationState(),
  });

  assert.equal(first.hasMore, true);
  const second = await consumeResultPage({
    fetchPage: async () => {
      throw new Error("must not fetch again");
    },
    maxUpstreamPages: 12,
    resultsPerPage: 10,
    state: first.state,
  });
  assert.deepEqual(resultNumbers(second.results), [11, 12, 13]);
  assert.equal(second.hasMore, false);
});

test("normalized URLs deduplicate differently spelled links across upstream pages", async () => {
  const pages = {
    1: [
      {
        title: "Learn",
        url: "https://www.example.test/learn",
      },
    ],
    2: [
      {
        title: "Learn",
        url: "https://example.test/learn/",
      },
      {
        title: "Other",
        url: "https://example.test/other",
      },
    ],
  };
  const consumed = await consumeResultPage({
    fetchPage: async (page) => ({ results: pages[page] ?? [] }),
    maxPageFetches: 2,
    maxUpstreamPages: 12,
    resultsPerPage: 10,
    state: createPaginationState(),
  });

  assert.deepEqual(
    consumed.results.map((result) => result.url),
    ["https://www.example.test/learn", "https://example.test/other"],
  );
});

test("web pagination ignores tracking fields across native pages", async () => {
  const pages = [
    [{ url: "https://www.example.test/learn" }],
    [
      { url: "https://example.test/learn/?utm_source=fallback" },
      { url: "https://example.test/other" },
    ],
  ];
  const consume = (state) =>
    consumeResultPage({
      state,
      fetchPage: async (page) => ({ results: pages[page - 1] }),
      maxUpstreamPages: 2,
      resultsPerPage: 1,
    });
  const first = await consume(createPaginationState());
  const next = await consume(first.state);
  assert.equal(next.results[0].url, "https://example.test/other");
  assert.equal(next.hasMore, false);
});

test("an entirely unusable upstream response does not trigger a fetch loop", async () => {
  const pages = [];
  const result = await consumeResultPage({
    state: createPaginationState(),
    fetchPage: async (page) => {
      pages.push(page);
      return { results: [null, {}] };
    },
    maxUpstreamPages: 12,
    resultsPerPage: 10,
  });
  assert.deepEqual(pages, [1]);
  assert.equal(result.hasMore, false);
});

test("malformed and unusable results never displace working links", async () => {
  const page = await consumeResultPage({
    fetchPage: async () => ({
      results: [
        null,
        [],
        { title: "No URL" },
        { url: "file:///missing" },
        {
          url: "https://example.test/article",
          imageUrl: "https://image.test/1",
        },
        ...createResults(2, 2),
      ],
      exhausted: true,
    }),
    maxUpstreamPages: 2,
    resultsPerPage: 2,
    state: createPaginationState(),
  });
  assert.equal(page.results[0].imageUrl, "https://image.test/1");
  assert.equal(page.results[1].url, "https://example.test/2");
  assert.equal(page.state.seenResultCount, 3);
  assert.deepEqual(resultNumbers(page.state.bufferedResults), [3]);
});

test("a failed next provider page preserves its numeric position and delivers overflow", async () => {
  const calls = [];
  const fetchPage = async (page, engines, offsets) => {
    calls.push({ page, engines, offsets });
    if (page === 1)
      return {
        results: createResults(1, 29),
        nextEngines: ["bing"],
        nextOffsets: { bing: 30 },
      };
    if (calls.length === 2)
      return {
        retryable: true,
        results: [],
        providerFailures: [{ engine: "bing", reason: "timeout" }],
      };
    return { results: createResults(30, 20), exhausted: true };
  };
  const next = (state) =>
    consumeResultPage({
      state,
      fetchPage,
      maxPageFetches: 1,
      maxUpstreamPages: 12,
      resultsPerPage: 20,
    });
  const initial = await next(createPaginationState());
  const overflow = await next(initial.state);
  assert.equal(overflow.results.length, 9);
  assert.equal(overflow.hasMore, true);
  assert.deepEqual(overflow.providerFailures, [
    { engine: "bing", reason: "timeout" },
  ]);
  const resumed = await next(overflow.state);
  assert.equal(resumed.results.length, 20);
  assert.equal(resumed.hasMore, false);
  assert.deepEqual(calls[1], {
    page: 2,
    engines: ["bing"],
    offsets: { bing: 30 },
  });
  assert.deepEqual(calls[1], calls[2]);
});

test("the cursor remembers which engines are a page behind and rejects anything else", async () => {
  const requests = [];
  const fetchPage = async (page, engines, _offsets, pages) => {
    requests.push({ page, engines, pages });
    return {
      results: createResults(page * 20, 20),
      nextEngines: ["bing", "brave"],
      nextPages: { bing: page + 1, brave: page },
    };
  };
  const next = (state) =>
    consumeResultPage({
      state,
      fetchPage,
      maxPageFetches: 1,
      maxUpstreamPages: 12,
      resultsPerPage: 20,
    });
  const { state } = await next(createPaginationState());
  assert.equal(isPaginationState(structuredClone(state)), true);
  await next(state);
  assert.deepEqual(requests[1], {
    page: 2,
    engines: ["bing", "brave"],
    pages: { bing: 2, brave: 1 },
  });

  // Cursors written before this field existed stay valid.
  assert.equal(isPaginationState({ ...state, nextPages: undefined }), true);
  for (const nextPages of [
    null,
    [],
    { bing: 0 },
    { bing: 101 },
    { bing: 1.5 },
    { bing: "2" },
    { google: 2 },
  ]) {
    assert.equal(
      isPaginationState({ ...state, nextPages }),
      false,
      JSON.stringify(nextPages),
    );
  }
});

test("a page shown before its address was known is not shown again", async () => {
  const url = "https://example.test/alpine-flowers";
  const pages = [
    [
      {
        title: "Alpine flowers in spring",
        url: "https://example.test/",
        hidden: { link: "google:1", length: url.length },
      },
      {
        title: "Something else entirely",
        url: "https://example.test/",
        hidden: { link: "google:2", length: url.length },
      },
    ],
    [
      { title: "Alpine flowers in spring - Example", url },
      { title: "Another page", url: "https://example.test/another-page-here" },
    ],
  ];
  const fetchPage = async (page) => ({ results: pages[page - 1] });
  const options = { fetchPage, maxUpstreamPages: 2, resultsPerPage: 2 };
  const first = await consumeResultPage({
    ...options,
    state: createPaginationState(),
  });
  assert.equal(first.results.length, 2);
  const second = await consumeResultPage({ ...options, state: first.state });
  assert.deepEqual(
    second.results.map(({ title }) => title),
    ["Another page"],
  );
});
