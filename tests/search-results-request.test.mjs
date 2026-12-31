import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const sourceRoot = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(
      specifier.startsWith("@/")
        ? new URL(`${specifier.slice(2)}.ts`, sourceRoot).href
        : specifier,
      context,
    );
  },
});

const { fetchSearchPageData, fetchSearchPages, getSearchErrorMessage } =
  await import("../src/features/search/components/use-search-results.ts");

const fallback = "Die Suchanfrage ist fehlgeschlagen.";

async function failureMessage(t, respond) {
  t.mock.method(globalThis, "fetch", respond);

  try {
    await fetchSearchPageData(
      "q=rust",
      1,
      new AbortController().signal,
      fallback,
    );
  } catch (error) {
    return getSearchErrorMessage(error, fallback);
  }

  return undefined;
}

test("a dropped connection shows the translated message, not the browser's", async (t) => {
  assert.equal(
    await failureMessage(t, async () => {
      throw new TypeError("Failed to fetch");
    }),
    fallback,
  );
});

test("a login page from a proxy does not show a JSON parser error", async (t) => {
  assert.equal(
    await failureMessage(t, async () => new Response("<html>login</html>")),
    fallback,
  );
  assert.equal(
    await failureMessage(
      t,
      async () => new Response("<html>bad gateway</html>", { status: 502 }),
    ),
    fallback,
  );
});

test("messages the server translated are shown as they are", async (t) => {
  for (const status of [410, 429]) {
    assert.equal(
      await failureMessage(t, async () =>
        Response.json({ message: `Meldung ${status}` }, { status }),
      ),
      `Meldung ${status}`,
    );
  }
});

function servePages(t, failingPage) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const params = new URL(input, "http://localhost").searchParams;
    const page = Number(params.get("page") ?? 1);
    requests.push([page, params.get("cursor")]);

    if (page === failingPage) {
      return Response.json({ message: `Page ${page} failed` }, { status: 503 });
    }

    return Response.json({
      query: "rust",
      tab: "all",
      page,
      results: [
        {
          id: `r${page}`,
          kind: "web",
          title: "r",
          url: `https://r${page}.test/`,
        },
      ],
      suggestions: [],
      answers: [],
      cards: [],
      infoboxes: [],
      providerFailures: [],
      hasMore: page < 3,
      nextPageCursor: page < 3 ? `cursor-${page + 1}` : undefined,
    });
  });
  return requests;
}

const loadPages = (count) =>
  fetchSearchPages("q=rust", count, new AbortController().signal, fallback);

test("a later page that fails keeps the pages before it", async (t) => {
  servePages(t, 3);
  const { data, error } = await loadPages(3);

  assert.deepEqual(
    data.results.map(({ id }) => id),
    ["r1", "r2"],
  );
  assert.equal(getSearchErrorMessage(error, fallback), "Page 3 failed");
  // A retry continues exactly where the failure was.
  assert.equal(data.page, 2);
  assert.equal(data.nextPageCursor, "cursor-3");
});

test("requested pages load in order, each with the cursor of the last", async (t) => {
  const requests = servePages(t);
  const { data, error } = await loadPages(5);

  assert.equal(error, undefined);
  assert.equal(data.results.length, 3);
  assert.deepEqual(requests, [
    [1, null],
    [2, "cursor-2"],
    [3, "cursor-3"],
  ]);
});

test("a first page that fails is an error of the whole search", async (t) => {
  servePages(t, 1);
  await assert.rejects(loadPages(3), /Page 1 failed/u);
});
