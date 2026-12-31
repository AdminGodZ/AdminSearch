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

const { createDefaultPreferences } = await import(
  "../src/features/settings/lib/preferences.ts"
);
const {
  readPersistedPreferencesFromBrowser,
  storePreferences,
  subscribeToPreferences,
  updateStoredEngine,
  updateStoredSettings,
} = await import("../src/features/settings/lib/preferences-client.ts");

/** One browser tab. Tabs share the cookie jar but not their window. */
function openTab(t, jar = { value: "", writes: [] }, { blocked = false } = {}) {
  const window = new EventTarget();
  window.localStorage = {
    setItem() {
      if (blocked) throw new Error("SecurityError");
    },
  };
  globalThis.window = window;
  globalThis.document = {
    get cookie() {
      return jar.value;
    },
    set cookie(cookie) {
      jar.writes.push(cookie);
      if (!blocked) jar.value = cookie.split(";")[0];
    },
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  return jar;
}

function preferencesWith(settings) {
  const preferences = createDefaultPreferences();
  Object.assign(preferences.settings, settings);
  return preferences;
}

test("session-only settings stay session-only when another tab changes them", (t) => {
  const jar = openTab(t);
  storePreferences(preferencesWith({ storeDefaultsLocally: false }));
  assert.doesNotMatch(jar.writes.at(-1), /Max-Age/u);

  openTab(t, jar);
  assert.equal(updateStoredSettings({ theme: "dark" }), true);
  assert.doesNotMatch(jar.writes.at(-1), /Max-Age/u);
  assert.equal(readPersistedPreferencesFromBrowser().settings.theme, "dark");

  updateStoredSettings({ storeDefaultsLocally: true });
  assert.match(jar.writes.at(-1), /Max-Age=31536000/u);
});

test("a page that was open for a while only saves what was changed on it", (t) => {
  openTab(t);
  storePreferences(preferencesWith({ uiLanguage: "de" }));

  // Another tab saves first.
  updateStoredSettings({ trackerCleaner: true });
  updateStoredEngine("general", "startpage", false);

  assert.equal(updateStoredSettings({ compactDensity: true }), true);
  assert.equal(updateStoredEngine("general", "bing", false), true);
  assert.equal(updateStoredEngine("news", "brave", false), true);

  const { engines, settings } = readPersistedPreferencesFromBrowser();
  assert.equal(settings.uiLanguage, "de");
  assert.equal(settings.trackerCleaner, true);
  assert.equal(settings.compactDensity, true);
  assert.deepEqual([...engines.general], ["google", "duckduckgo", "brave"]);
  assert.equal(engines.news.has("brave"), false);
  assert.equal(engines.images.has("brave"), true);

  updateStoredEngine("general", "bing", true);
  assert.equal(
    readPersistedPreferencesFromBrowser().engines.general.has("bing"),
    true,
  );
});

test("a refused cookie leaves an engine as it was", (t) => {
  openTab(t, undefined, { blocked: true });

  assert.equal(updateStoredEngine("general", "bing", false), false);
  assert.equal(
    readPersistedPreferencesFromBrowser().engines.general.has("bing"),
    true,
  );
});

test("rewriting an outdated cookie keeps its lifetime", (t) => {
  const old = { version: 5, settings: { storeDefaultsLocally: false } };
  const jar = openTab(t, {
    value: `adminsearch-settings=${encodeURIComponent(JSON.stringify(old))}`,
    writes: [],
  });

  readPersistedPreferencesFromBrowser();
  assert.equal(jar.writes.length, 1);
  assert.doesNotMatch(jar.writes[0], /Max-Age/u);
});

test("a refused cookie is reported and not announced as a change", (t) => {
  openTab(t, undefined, { blocked: true });
  let calls = 0;
  subscribeToPreferences(() => {
    calls += 1;
  });

  assert.equal(storePreferences(preferencesWith({ theme: "dark" })), false);
  assert.equal(calls, 0);
});

test("subscribers hear about saves here, in other tabs and after a page is restored", (t) => {
  openTab(t);
  let calls = 0;
  const unsubscribe = subscribeToPreferences(() => {
    calls += 1;
  });
  const send = (type, properties) =>
    window.dispatchEvent(Object.assign(new Event(type), properties));

  updateStoredSettings({ uiLanguage: "de" });
  assert.equal(calls, 1);
  send("storage", { key: "adminsearch-settings-sync" });
  assert.equal(calls, 2);
  send("pageshow", { persisted: true });
  assert.equal(calls, 3);

  send("storage", { key: "theme" });
  send("pageshow", { persisted: false });
  assert.equal(calls, 3);

  unsubscribe();
  updateStoredSettings({ uiLanguage: "en" });
  assert.equal(calls, 3);
});
