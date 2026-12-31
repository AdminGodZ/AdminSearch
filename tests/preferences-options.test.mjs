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

const {
  autocompleteProviders,
  defaultEngineState,
  defaultSettingsState,
  engineCatalog,
  faviconResolvers,
  getEngineGroupForTab,
  getAutocompleteScope,
  normalizePlace,
  parsePreferencesCookie,
  preferencesCookieNeedsMigration,
  samePreferences,
  serializePreferencesCookie,
} = await import("../src/features/settings/lib/preferences.ts");
const { createSearchRuntimeKey } = await import(
  "../src/features/search/lib/request-key.ts"
);

function encodeCookie(payload) {
  return encodeURIComponent(JSON.stringify(payload));
}

test("a color theme saved by an older version is dropped and the appearance kept", () => {
  assert.equal(parsePreferencesCookie().settings.theme, "light");

  for (const version of [3, 4, 5, 6]) {
    const preferences = parsePreferencesCookie(
      encodeCookie({
        version,
        settings: { colorTheme: "linear", theme: "dark" },
      }),
    );
    assert.equal(preferences.settings.theme, "dark");

    const rewritten = serializePreferencesCookie(preferences);
    assert.doesNotMatch(decodeURIComponent(rewritten), /colorTheme/u);
    assert.deepEqual(parsePreferencesCookie(rewritten), preferences);
  }
});

test("provider catalogs contain every requested autocomplete and favicon choice", () => {
  assert.deepEqual(
    [...autocompleteProviders],
    [
      "bing",
      "brave",
      "duckduckgo",
      "google",
      "kagi",
      "qwant",
      "startpage",
      "wikipedia",
    ],
  );
  assert.deepEqual(
    [...faviconResolvers],
    ["google", "duckduckgo", "kagi", "yandex"],
  );
});

test("retired preference schemas migrate while Tor Check remains opt-in", () => {
  const legacyCookie = encodeCookie({
    version: 3,
    settings: { safeSearch: "2", torCheck: true, engineTokens: ["secret"] },
    engines: { general: ["brave", "not-an-engine"] },
  });
  const parsed = parsePreferencesCookie(legacyCookie);

  assert.equal(preferencesCookieNeedsMigration(legacyCookie), true);
  assert.equal(parsed.settings.safeSearch, "2");
  assert.equal(parsed.settings.torCheck, true);
  assert.deepEqual([...parsed.engines.general], ["brave"]);
  assert.deepEqual(parsed.engines.news, defaultEngineState.news);

  const rewritten = serializePreferencesCookie(parsed);
  assert.equal(preferencesCookieNeedsMigration(rewritten), false);
  assert.doesNotMatch(decodeURIComponent(rewritten), /engineTokens|secret/u);
  assert.deepEqual(parsePreferencesCookie(rewritten), parsed);

  assert.equal(defaultSettingsState.torCheck, false);
});

test("invalid preference values fall back to defaults", () => {
  const parsed = parsePreferencesCookie(
    encodeCookie({
      version: 4,
      settings: {
        theme: "neon",
        loadMoreCount: "1000",
        openInNewTab: "yes",
        locale: " de ",
      },
    }),
  );

  assert.equal(parsed.settings.theme, defaultSettingsState.theme);
  assert.equal(
    parsed.settings.loadMoreCount,
    defaultSettingsState.loadMoreCount,
  );
  assert.equal(parsed.settings.openInNewTab, defaultSettingsState.openInNewTab);
  assert.equal(parsed.settings.locale, "de");
  assert.deepEqual(
    parsePreferencesCookie("%E0%A4%A"),
    parsePreferencesCookie(),
  );
  assert.deepEqual(
    parsePreferencesCookie(encodeCookie({ version: 99 })),
    parsePreferencesCookie(),
  );
});

test("a place is kept as typed, on one line and not too long", () => {
  for (const [typed, kept] of [
    ["  8400 \n Winterthur ", "8400 Winterthur"],
    ["Saint-Étienne, France", "Saint-Étienne, France"],
    [`${"東".repeat(59)} 京都`, "東".repeat(59)],
    ["Bern\ud800", "Bern"],
    [{ name: "Bern" }, ""],
    [undefined, ""],
  ]) {
    assert.equal(normalizePlace(typed), kept);
    const preferences = parsePreferencesCookie(
      encodeCookie({ version: 7, settings: { place: typed } }),
    );
    assert.equal(preferences.settings.place, kept);
    assert.deepEqual(
      parsePreferencesCookie(serializePreferencesCookie(preferences)),
      preferences,
    );
  }

  const runtime = (place, tab) => {
    const preferences = parsePreferencesCookie();
    preferences.settings.place = place;
    return createSearchRuntimeKey(preferences, tab);
  };
  assert.notEqual(runtime("Bern"), runtime("Basel"));
  // It only counts for the web.
  assert.equal(runtime("Bern", "images"), runtime("Basel", "images"));
});

test("the AI answer is on until somebody turns it off", () => {
  const read = (settings) =>
    parsePreferencesCookie(encodeCookie({ version: 7, settings }));
  assert.equal(read({}).settings.aiAnswer, true);
  assert.equal(read({ aiAnswer: "no" }).settings.aiAnswer, true);
  const off = read({ aiAnswer: false });
  assert.equal(off.settings.aiAnswer, false);
  assert.deepEqual(
    parsePreferencesCookie(serializePreferencesCookie(off)),
    off,
  );
});

test("the weather is in degrees Celsius unless somebody wants Fahrenheit", () => {
  const read = (settings) =>
    parsePreferencesCookie(encodeCookie({ version: 7, settings }));
  assert.equal(read({}).settings.units, "metric");
  assert.equal(read({ units: "kelvin" }).settings.units, "metric");
  const imperial = read({ units: "imperial" });
  assert.equal(imperial.settings.units, "imperial");
  assert.deepEqual(
    parsePreferencesCookie(serializePreferencesCookie(imperial)),
    imperial,
  );
});

test("search tabs map onto engine groups", () => {
  assert.equal(getEngineGroupForTab("all"), "general");
  assert.equal(getEngineGroupForTab("images"), "images");
  assert.equal(getEngineGroupForTab("videos"), "videos");
  assert.equal(getEngineGroupForTab("news"), "news");
});

test("every tab offers its providers with an independent selection", () => {
  const everywhere = ["duckduckgo", "brave", "startpage", "bing"];
  for (const group of ["general", "images", "videos", "news"]) {
    const expected =
      group === "general" ? ["google", ...everywhere] : everywhere;
    assert.deepEqual(engineCatalog[group], expected);
    assert.deepEqual([...defaultEngineState[group]], expected);
  }
  const prefs = parsePreferencesCookie();
  prefs.engines.general.delete("bing");
  assert.ok(prefs.engines.images.has("bing"));
  assert.ok(defaultEngineState.general.has("bing"));
});

test("stored provider choices migrate by category, including legacy defaults and opt-outs", () => {
  const old = encodeCookie({
    version: 4,
    settings: { httpMethod: "post", imageProxy: true },
    engines: {
      general: [
        "duckduckgo",
        "ddg definitions",
        "brave",
        "google cse",
        "startpage",
      ],
      images: ["google images", "duckduckgo images"],
      videos: ["youtube", "google videos"],
      news: ["brave.news", "mojeek news"],
    },
  });
  const prefs = parsePreferencesCookie(old);
  assert.deepEqual([...prefs.engines.images], ["bing", "brave"]);
  for (const group of ["general", "videos"])
    assert.deepEqual(prefs.engines[group], defaultEngineState[group]);
  assert.deepEqual([...prefs.engines.news], ["brave"]);
  const fresh = serializePreferencesCookie(prefs);
  assert.equal(preferencesCookieNeedsMigration(fresh), false);
  assert.doesNotMatch(
    decodeURIComponent(fresh),
    /httpMethod|imageProxy|google cse/u,
  );
  assert.deepEqual(parsePreferencesCookie(fresh), prefs);
  const oldImages = (images) =>
    parsePreferencesCookie(encodeCookie({ version: 5, engines: { images } }))
      .engines.images;
  assert.deepEqual(
    [...oldImages(["brave.images", "startpage images"])],
    ["brave", "startpage"],
  );
  assert.deepEqual([...oldImages([])], []);
  assert.deepEqual(
    oldImages([
      "brave.images",
      "startpage images",
      "mojeek images",
      "duckduckgo images",
    ]),
    defaultEngineState.images,
  );
  const current = parsePreferencesCookie(
    encodeCookie({
      version: 6,
      engines: { images: ["brave", "startpage", "mojeek", "duckduckgo"] },
    }),
  );
  assert.ok(!current.engines.images.has("bing"));
});

test("Google joins a saved full selection, never one somebody made", () => {
  const read = (general, version = 6) =>
    [
      ...parsePreferencesCookie(
        encodeCookie({ version, engines: { general, images: ["bing"] } }),
      ).engines.general,
    ].sort();
  const all = ["bing", "brave", "duckduckgo", "google", "startpage"];

  assert.deepEqual(read(["bing", "duckduckgo", "brave", "startpage"]), all);
  assert.deepEqual(
    read(["duckduckgo", "brave", "startpage", "mojeek", "bing"]),
    all,
  );
  assert.deepEqual(read(["duckduckgo", "brave"]), ["brave", "duckduckgo"]);
  // Since version 7 the same four mean that Google was switched off.
  assert.deepEqual(read(["bing", "duckduckgo", "brave", "startpage"], 7), [
    "bing",
    "brave",
    "duckduckgo",
    "startpage",
  ]);
});

test("a saved Mojeek choice is dropped without emptying the tab", () => {
  const groups = ["general", "images", "videos", "news"];
  for (const group of groups) {
    const saved = (selection) =>
      parsePreferencesCookie(
        encodeCookie({ version: 6, engines: { [group]: selection } }),
      ).engines[group];
    assert.deepEqual([...saved(["mojeek", "brave"])], ["brave"]);
    assert.deepEqual(saved(["mojeek"]), defaultEngineState[group]);
    assert.deepEqual([...saved([])], []);
  }
});

test("mixed old selections preserve the remaining providers instead of enabling every engine", () => {
  const { engines } = parsePreferencesCookie(
    encodeCookie({
      version: 4,
      engines: {
        general: ["duckduckgo", "ddg definitions"],
        news: ["brave.news", "reuters"],
        videos: ["bing videos", "youtube"],
        images: ["startpage images", "qwant images"],
      },
    }),
  );
  assert.deepEqual([...engines.general], ["duckduckgo"]);
  assert.deepEqual([...engines.news], ["brave"]);
  assert.deepEqual([...engines.videos], ["bing"]);
  assert.deepEqual([...engines.images], ["startpage"]);
});

test("a removed suggestion provider cannot silently select another one", () => {
  for (const autocomplete of ["off", "retired", "", null]) {
    const { settings } = parsePreferencesCookie(
      encodeCookie({ version: 4, settings: { autocomplete } }),
    );
    assert.equal(settings.autocomplete, "off");
  }
  const prefs = parsePreferencesCookie(
    encodeCookie({ version: 4, engines: { images: ["google images"] } }),
  );
  assert.deepEqual([...prefs.engines.images], ["bing", "brave"]);
});

test("a suggestion cache belongs to the selected provider and locale and disappears when off", () => {
  const scope = (autocomplete, locale = "en") =>
    getAutocompleteScope({ autocomplete, locale });
  assert.equal(scope("off"), null);
  assert.equal(scope("retired"), null);
  for (const provider of autocompleteProviders) {
    assert.ok(scope(provider));
    assert.notEqual(scope(provider, "de-CH"), scope(provider, "de"));
    assert.notEqual(scope(provider, "en"), scope(provider, "en-US"));
  }
  assert.equal(
    new Set(autocompleteProviders.map((id) => scope(id))).size,
    autocompleteProviders.length,
  );
});

test("preferences are compared by value, whatever order engines were enabled in", () => {
  const left = parsePreferencesCookie();
  const right = parsePreferencesCookie();
  right.engines.videos.delete("duckduckgo");
  assert.equal(samePreferences(left, right), false);
  right.engines.videos.add("duckduckgo");
  assert.equal(samePreferences(left, right), true);
  right.settings.safeSearch = "2";
  assert.equal(samePreferences(left, right), false);
});
