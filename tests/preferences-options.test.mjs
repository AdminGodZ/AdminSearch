import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
  getPluginPreferenceState,
  parsePreferencesCookie,
  preferencesCookieNeedsMigration,
  serializePreferencesCookie,
} = await import("../src/features/settings/lib/preferences.ts");

function encodeCookie(payload) {
  return encodeURIComponent(JSON.stringify(payload));
}

test("Vercel is the default palette without overriding saved themes or appearance", () => {
  assert.equal(parsePreferencesCookie().settings.colorTheme, "vercel");
  assert.equal(parsePreferencesCookie().settings.theme, "light");

  for (const version of [3, 4, 5]) {
    for (const colorTheme of [undefined, "unknown", "github", "linear"]) {
      const preferences = parsePreferencesCookie(
        encodeCookie({ version, settings: { colorTheme, theme: "dark" } }),
      );
      assert.equal(
        preferences.settings.colorTheme,
        colorTheme === "github" || colorTheme === "linear"
          ? colorTheme
          : "vercel",
      );
      assert.equal(preferences.settings.theme, "dark");
      assert.deepEqual(
        parsePreferencesCookie(serializePreferencesCookie(preferences)),
        preferences,
      );
    }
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
  assert.ok(
    getPluginPreferenceState(defaultSettingsState).disabledPlugins.includes(
      "tor_check",
    ),
  );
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

test("search tabs map onto engine groups", () => {
  assert.equal(getEngineGroupForTab("all"), "general");
  assert.equal(getEngineGroupForTab("images"), "images");
  assert.equal(getEngineGroupForTab("videos"), "videos");
  assert.equal(getEngineGroupForTab("news"), "news");
});

test("regular Google web search stays selectable while CSE remains the default", async () => {
  const searxngSettings = await readFile(
    new URL("../searxng/core-config/settings.yml", import.meta.url),
    "utf8",
  );

  assert.ok(defaultEngineState.general.has("google cse"));
  assert.ok(!defaultEngineState.general.has("google"));
  assert.ok(!defaultEngineState.images.has("google images"));
  assert.deepEqual(
    [...defaultEngineState.videos],
    ["youtube", "google videos"],
  );
  assert.match(
    searxngSettings,
    /- name: google\n {4}disabled: false\n {2}- name: google cse\n {4}disabled: false/u,
  );
});

test("image defaults migrate retired providers and preserve supported choices and opt-outs", () => {
  const expected = [
    "duckduckgo images",
    "brave.images",
    "startpage images",
    "mojeek images",
  ];
  assert.deepEqual(engineCatalog.images, expected);
  assert.deepEqual([...defaultEngineState.images], expected);
  for (const [images, want] of [
    [["duckduckgo images", "google images"], expected],
    [
      [
        "google cse images",
        "startpage images",
        "brave.images",
        "duckduckgo images",
      ],
      expected,
    ],
    [["mojeek images"], ["mojeek images"]],
    [[], []],
  ]) {
    const old = encodeCookie({
      version: 4,
      engines: { images },
      settings: { colorTheme: "linear" },
    });
    const prefs = parsePreferencesCookie(old);
    assert.equal(preferencesCookieNeedsMigration(old), true);
    assert.deepEqual([...prefs.engines.images], want);
    assert.equal(prefs.settings.colorTheme, "linear");
    const rewritten = serializePreferencesCookie(prefs);
    assert.equal(preferencesCookieNeedsMigration(rewritten), false);
    assert.deepEqual(parsePreferencesCookie(rewritten), prefs);
  }
});
