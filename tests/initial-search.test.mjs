import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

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
    if (specifier.startsWith("@/"))
      return next(new URL(`${specifier.slice(2)}.ts`, root).href, context);
    return next(specifier, context);
  },
});

const { loadInitialSearch } = await import(
  "../src/features/search/server/initial-search.ts"
);
const { parseSearchRequest } = await import(
  "../src/features/search/server/schema.ts"
);

function createPage(page) {
  return {
    ok: true,
    payload: {
      query: "rust",
      tab: "all",
      page,
      results: [
        {
          id: `all-${page}`,
          kind: "web",
          title: `Result ${page}`,
          url: `https://example.test/${page}`,
        },
      ],
      suggestions: [],
      answers: [],
      cards: [],
      infoboxes: [],
      providerFailures: [],
      hasMore: true,
      nextPageCursor: `cursor-for-${page + 1}`,
    },
  };
}

function load(requestedPage, respond) {
  const requests = [];
  globalThis.executeSearchStub = async ({ searchParams }) => {
    const page = Number(searchParams.get("page") ?? 1);
    requests.push([page, searchParams.get("cursor")]);
    return respond(page);
  };
  return loadInitialSearch({
    queryStringWithoutPage: "q=rust",
    requestedPage,
    requestHeaders: new Headers(),
    preferences: {},
    requestKey: "key",
  }).then((result) => ({ requests, result }));
}

const failure = { ok: false, payload: { message: "Unavailable" }, status: 503 };

test("a page opened directly keeps what loaded before a later page failed", async () => {
  const { requests, result } = await load(4, (page) =>
    page === 3 ? failure : createPage(page),
  );
  assert.deepEqual(requests, [
    [1, null],
    [2, "cursor-for-2"],
    [3, "cursor-for-3"],
  ]);
  assert.equal(result.status, "success");
  assert.deepEqual(
    result.data.results.map(({ title }) => title),
    ["Result 1", "Result 2"],
  );
  // "Load more" repeats exactly the page that failed.
  assert.equal(result.data.page, 2);
  assert.equal(result.data.hasMore, true);
  assert.equal(result.data.nextPageCursor, "cursor-for-3");
});

test("a failed first page is an error", async () => {
  const { result } = await load(3, () => failure);
  assert.deepEqual(result, {
    status: "error",
    requestKey: "key",
    message: "Unavailable",
  });
});

test("empty search parameters mean their defaults", () => {
  const parse = (query) => parseSearchRequest(new URLSearchParams(query));
  assert.deepEqual(
    parse("q=rust&tab=&page=&language=&timeRange=&safeSearch="),
    parse("q=rust"),
  );
  assert.equal(parse("q=rust").tab, "all");
  assert.equal(parse("q=rust").page, 1);
  for (const query of ["q=", "q=rust&tab=maps", "q=rust&page=0"]) {
    assert.throws(() => parse(query), { name: "ZodError" }, query);
  }
});
