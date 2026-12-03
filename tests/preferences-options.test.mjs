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

test("regular Google engines stay selectable while CSE remains the default", async () => {
  const searxngSettings = await readFile(
    new URL("../searxng/core-config/settings.yml", import.meta.url),
    "utf8",
  );

  assert.ok(defaultEngineState.general.has("google cse"));
  assert.ok(defaultEngineState.images.has("google cse images"));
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
  assert.match(
    searxngSettings,
    /- name: google images\n {4}disabled: false\n {2}- name: google cse images\n {4}disabled: false/u,
  );
});
