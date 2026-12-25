import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const sourceRoot = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return nextResolve(
        new URL(`${specifier.slice(2)}.ts`, sourceRoot).href,
        context,
      );
    }

    return nextResolve(specifier, context);
  },
});

const { readIntegerEnv } = await import("../src/server/env.ts");
const {
  applySearchPreferenceDefaults,
  createSearchPageParams,
  getSearchPageState,
  normalizeSearchTimeRange,
} = await import("../src/features/search/lib/url-state.ts");
const { parseSearchRequest } = await import(
  "../src/features/search/server/schema.ts"
);
const { createDefaultPreferences } = await import(
  "../src/features/settings/lib/preferences.ts"
);

test("the displayed query, filters and API agree on the first repeated value", () => {
  const params = new URLSearchParams(
    "q=first&q=second&tab=news&tab=images&safeSearch=2&safeSearch=0&language=de&language=en&page=2&page=5&cursor=stale",
  );
  const route = getSearchPageState(params, createDefaultPreferences());
  const request = parseSearchRequest(params);
  assert.equal(request.q, "first");
  assert.equal(route.currentQuery, request.q);
  assert.equal(route.currentTab, request.tab);
  assert.equal(route.currentSafeSearch, request.safeSearch);
  assert.equal(route.currentLanguage, request.language);
  assert.equal(route.requestedPage, request.page);
  assert.doesNotMatch(route.queryStringWithoutPage, /page=|cursor=/u);
  assert.equal(params.get("cursor"), "stale");
});

test("the page never sends a filter value the search would reject", () => {
  const preferences = createDefaultPreferences();
  Object.assign(preferences.settings, {
    defaultTab: "news",
    locale: "de",
    timeRange: "month",
    safeSearch: "2",
  });

  for (const query of [
    "tab=foo",
    "tab=",
    "tab=%20images",
    "tab=foo&tab=images",
    "timeRange=week",
    "safeSearch=9",
    "safeSearch=strict",
    "language=english",
    "language=en;q=1",
    `language=en${"-abcdefgh".repeat(3)}`,
  ]) {
    const route = getSearchPageState(
      new URLSearchParams(`q=rust&${query}`),
      preferences,
    );
    const request = parseSearchRequest(
      new URLSearchParams(route.queryStringWithoutPage),
    );

    // An unknown value counts as missing, so the saved default applies.
    assert.deepEqual(
      [request.tab, request.language, request.timeRange, request.safeSearch],
      ["news", "de", "month", 2],
      query,
    );
    assert.equal(route.currentTab, request.tab, query);
    assert.equal(route.currentLanguage, request.language, query);
    assert.equal(route.currentTimeRange, request.timeRange, query);
    assert.equal(route.currentSafeSearch, request.safeSearch, query);
  }

  const explicit = getSearchPageState(
    new URLSearchParams(
      "q=rust&tab=all&language=auto&timeRange=any&safeSearch=0",
    ),
    preferences,
  );
  assert.equal(
    explicit.queryStringWithoutPage,
    "q=rust&tab=all&language=auto&timeRange=any&safeSearch=0",
  );
});

test("search pages share cached results within a locale but use distinct request keys", () => {
  const preferences = createDefaultPreferences();
  const page = (n) =>
    getSearchPageState(new URLSearchParams(`q=rust&page=${n}`), preferences);
  const first = page(1);
  assert.equal(first.searchCacheKey, page(2).searchCacheKey);
  assert.notEqual(first.requestKey, page(2).requestKey);
  preferences.settings.uiLanguage = "de";
  assert.notEqual(first.searchCacheKey, page(1).searchCacheKey);
});

test("only the cursor returned for the requested page can be reused", () => {
  const query = "q=rust&safeSearch=2&page=9&cursor=old";
  assert.equal(
    createSearchPageParams(query, 1, "old").toString(),
    "q=rust&safeSearch=2",
  );
  assert.equal(
    createSearchPageParams(query, 2).toString(),
    "q=rust&safeSearch=2&page=2",
  );
  assert.equal(
    createSearchPageParams(query, 2, "next").toString(),
    "q=rust&safeSearch=2&page=2&cursor=next",
  );
});

function withEnv(name, value, run) {
  const previous = process.env[name];

  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }

  try {
    return run();
  } finally {
    if (previous === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = previous;
    }
  }
}

test("integer env values fall back when malformed or out of range", () => {
  const read = (value) =>
    withEnv("ADMINSEARCH_TEST_INT", value, () =>
      readIntegerEnv("ADMINSEARCH_TEST_INT", 60_000, {
        min: 1_000,
        max: 90_000,
      }),
    );

  assert.equal(read(undefined), 60_000);
  assert.equal(read(""), 60_000);
  assert.equal(read("abc"), 60_000);
  assert.equal(read("1.5"), 60_000);
  assert.equal(read("999"), 60_000);
  assert.equal(read("90001"), 60_000);
  assert.equal(read(" 30000 "), 30_000);
});

test("a language tag must be safe to send in a language header", () => {
  for (const value of ["en-US", "de-CH", "fr", "all"]) {
    assert.equal(
      parseSearchRequest(new URLSearchParams({ q: "x", language: value }))
        .language,
      value,
    );
  }
  for (const value of ["en;xx", "en\r\ninvalid", "fr xx", "xx-"]) {
    assert.throws(() =>
      parseSearchRequest(new URLSearchParams({ q: "x", language: value })),
    );
  }
});

test("explicit auto language and any time range override saved defaults", () => {
  const defaults = {
    defaultTab: "news",
    language: "de",
    safeSearch: 2,
    timeRange: "year",
  };

  assert.equal(
    applySearchPreferenceDefaults(
      new URLSearchParams("q=x&language=auto&timeRange=any&safeSearch=0"),
      defaults,
    ).toString(),
    "q=x&language=auto&timeRange=any&safeSearch=0&tab=news",
  );
  assert.equal(
    applySearchPreferenceDefaults(
      new URLSearchParams("q=x"),
      defaults,
    ).toString(),
    "q=x&tab=news&language=de&timeRange=year&safeSearch=2",
  );
  assert.equal(normalizeSearchTimeRange("any"), "any");
  assert.equal(normalizeSearchTimeRange("week"), undefined);
});

test("regional defaults are preserved for provider market selection", () => {
  const prefs = createDefaultPreferences();
  for (const locale of ["en-US", "de-CH"]) {
    prefs.settings.locale = locale;
    const route = getSearchPageState(new URLSearchParams("q=water"), prefs);
    assert.equal(route.currentLanguage, locale);
    assert.equal(
      parseSearchRequest(new URLSearchParams(route.queryStringWithoutPage))
        .language,
      locale,
    );
  }
});
