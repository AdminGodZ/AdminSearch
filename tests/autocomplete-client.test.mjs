import assert from "node:assert/strict";
import test from "node:test";

import {
  AUTOCOMPLETE_REQUEST_SPACING_MS,
  bridgeSuggestions,
  createAutocompleteClient,
  normalizeAutocompleteQuery,
} from "../src/features/search/lib/autocomplete-client.ts";

function createTestAutocompleteClient(options = {}) {
  return createAutocompleteClient({
    maxQueryLength: 128,
    maxSuggestions: 8,
    minQueryLength: 2,
    ...options,
  });
}

test("autocomplete queries are normalized and client results stay capped", async () => {
  const requestedUrls = [];
  const client = createTestAutocompleteClient({
    fetcher: async (input) => {
      requestedUrls.push(String(input));
      return Response.json({
        suggestions: Array.from(
          { length: 10 },
          (_, index) => `suggestion ${index + 1}`,
        ),
      });
    },
  });

  assert.equal(
    normalizeAutocompleteQuery("  GooGle   search\nquery  "),
    "GooGle search query",
  );

  const first = await client.requestSuggestions("  GooGle   search  ");
  const cached = await client.requestSuggestions("google search");

  assert.equal(first.length, 8);
  assert.deepEqual(cached, first);
  assert.deepEqual(requestedUrls, ["/api/autocomplete?q=GooGle%20search"]);
});

test("autocomplete cache entries expire and empty responses are not retained", async () => {
  let currentTime = 1_000;
  let requestCount = 0;
  let returnEmpty = false;
  const client = createTestAutocompleteClient({
    cacheTtlMs: 100,
    fetcher: async () => {
      requestCount += 1;
      return Response.json({
        suggestions: returnEmpty ? [] : ["privacy search"],
      });
    },
    now: () => currentTime,
  });

  await client.requestSuggestions("privacy");
  currentTime += 99;
  await client.requestSuggestions("PRIVACY");
  assert.equal(requestCount, 1);

  currentTime += 1;
  await client.requestSuggestions("privacy");
  assert.equal(requestCount, 2);

  returnEmpty = true;
  await client.requestSuggestions("no results");
  await client.requestSuggestions("no results");
  assert.equal(requestCount, 4);
});

test("autocomplete memory cache is bounded with least-recently-used eviction", async () => {
  const client = createTestAutocompleteClient({
    cacheMaxEntries: 2,
    fetcher: async (input) => Response.json({ suggestions: [String(input)] }),
  });

  await client.requestSuggestions("alpha");
  await client.requestSuggestions("bravo");
  assert.ok(client.getCachedSuggestions("alpha"));
  await client.requestSuggestions("charlie");

  assert.ok(client.getCachedSuggestions("alpha"));
  assert.equal(client.getCachedSuggestions("bravo"), undefined);
  assert.ok(client.getCachedSuggestions("charlie"));
});

test("identical in-flight autocomplete queries share one request", async () => {
  let finishFetch;
  let requestCount = 0;
  const client = createTestAutocompleteClient({
    fetcher: (_input, _init) => {
      requestCount += 1;
      return new Promise((resolve) => {
        finishFetch = resolve;
      });
    },
  });
  const first = client.requestSuggestions("Google");
  const second = client.requestSuggestions("  google  ");

  assert.equal(requestCount, 1);
  assert.ok(finishFetch);
  finishFetch(Response.json({ suggestions: ["google search"] }));

  assert.deepEqual(await first, ["google search"]);
  assert.deepEqual(await second, ["google search"]);
});

test("invalid autocomplete lengths do not reach the API", async () => {
  let requestCount = 0;
  const client = createTestAutocompleteClient({
    fetcher: async () => {
      requestCount += 1;
      return Response.json({ suggestions: ["unexpected"] });
    },
  });

  assert.deepEqual(await client.requestSuggestions("a"), []);
  assert.deepEqual(await client.requestSuggestions("x".repeat(129)), []);
  assert.equal(requestCount, 0);
});

test("a failed request is not kept, and the next one starts anew", async () => {
  let requestCount = 0;
  const client = createTestAutocompleteClient({
    fetcher: async () => {
      requestCount += 1;
      if (requestCount === 1) throw new TypeError("offline");
      return requestCount === 2
        ? new Response(null, { status: 429 })
        : Response.json({ suggestions: ["rust lang"] });
    },
  });

  await assert.rejects(client.requestSuggestions("rust"), TypeError);
  assert.deepEqual(await client.requestSuggestions("rust"), []);
  assert.deepEqual(await client.requestSuggestions("rust"), ["rust lang"]);
});

test("the first request goes out at once, the next ones keep a distance", async () => {
  let currentTime = 1_000;
  const client = createTestAutocompleteClient({
    fetcher: async () => Response.json({ suggestions: ["velo bern"] }),
    now: () => currentTime,
  });

  assert.equal(client.getRequestDelay(), 0);
  await client.requestSuggestions("ve");
  assert.equal(client.getRequestDelay(), AUTOCOMPLETE_REQUEST_SPACING_MS);
  currentTime += 30;
  assert.equal(client.getRequestDelay(), AUTOCOMPLETE_REQUEST_SPACING_MS - 30);
  currentTime += 60;
  assert.equal(client.getRequestDelay(), 0);

  // A known answer needs no request, so it does not hold up the next one.
  await client.requestSuggestions("ve");
  assert.equal(client.getRequestDelay(), 0);
});

test("answers to shorter texts tell what fits a longer one", async () => {
  const answers = {
    ve: ["velo", "Velo Bern", "venedig", "velo kaufen"],
    vel: ["velo", "velo zürich", "Velo Bern", "velvet"],
  };
  const client = createTestAutocompleteClient({
    fetcher: async (input) =>
      Response.json({
        suggestions: answers[new URL(input, "http://x").searchParams.get("q")],
      }),
  });

  assert.deepEqual(client.getExpectedSuggestions("velo"), []);
  await client.requestSuggestions("ve");
  await client.requestSuggestions("vel");

  // The closest answer first, and never the text itself.
  assert.deepEqual(client.getExpectedSuggestions("VELO"), [
    "velo zürich",
    "Velo Bern",
    "velo kaufen",
  ]);
  assert.deepEqual(client.getExpectedSuggestions("velo  b"), ["Velo Bern"]);
  assert.deepEqual(client.getExpectedSuggestions("rust"), []);
});

test("the list keeps its height until the right answer is there", () => {
  const shown = {
    query: "vel",
    suggestions: ["velo", "velvet", "velo bern", "schnellvelo"],
  };

  assert.deepEqual(bridgeSuggestions("velo", ["velo kaufen"], shown), [
    "velo kaufen",
    "velo bern",
    "velvet",
    "schnellvelo",
  ]);
  // Also on the way back, but not for a different text.
  assert.deepEqual(
    bridgeSuggestions("ve", [], shown).toSorted(),
    shown.suggestions.toSorted(),
  );
  assert.deepEqual(bridgeSuggestions("rust", [], shown), []);
  assert.deepEqual(
    bridgeSuggestions("velo", ["velo kaufen"], { query: "", suggestions: [] }),
    ["velo kaufen"],
  );
});

test("the way to the provider is opened once, not with every focus", async () => {
  let currentTime = 1_000;
  const requested = [];
  const client = createTestAutocompleteClient({
    fetcher: async (input) => {
      requested.push(input);
      if (requested.length === 1) throw new TypeError("offline");
      return Response.json({ suggestions: ["rust lang"] });
    },
    now: () => currentTime,
  });

  client.warmUp();
  client.warmUp();
  assert.deepEqual(requested, ["/api/autocomplete"]);
  assert.equal(client.getRequestDelay(), 0, "the first letter does not wait");

  currentTime += 10 * 60_000;
  await client.requestSuggestions("rust");
  client.warmUp();
  assert.equal(requested.length, 2);
});
