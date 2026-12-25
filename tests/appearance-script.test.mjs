import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import vm from "node:vm";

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

const { getAppearanceScript } = await import(
  "../src/features/settings/lib/appearance-script.ts"
);
const { createDefaultPreferences, serializePreferencesCookie } = await import(
  "../src/features/settings/lib/preferences.ts"
);

function runScript(renderedMode, cookie, setItem) {
  const stored = new Map();

  vm.runInNewContext(`{${getAppearanceScript(renderedMode)}}`, {
    document: { cookie },
    localStorage: {
      setItem: setItem ?? ((name, value) => stored.set(name, value)),
    },
  });

  return stored.get("theme");
}

function settingsCookie(theme) {
  const { engines, settings } = createDefaultPreferences();
  const value = serializePreferencesCookie({
    engines,
    settings: { ...settings, theme },
  });
  return `adminsearch-settings=${value}`;
}

test("a choice made while the page was loading is kept", () => {
  assert.equal(runScript("light", settingsCookie("dark")), "dark");
  assert.equal(
    runScript("dark", `a=b; ${settingsCookie("system")}; c=d`),
    "system",
  );
});

test("without a readable choice the rendered appearance applies", () => {
  for (const cookie of [
    "",
    "other=1",
    "adminsearch-settings=%7Bbroken",
    "adminsearch-settings=%7B%22settings%22%3A%7B%22theme%22%3A%22neon%22%7D%7D",
  ]) {
    assert.equal(runScript("light", cookie), "light", cookie);
  }
});

test("blocked storage does not stop the page", () => {
  assert.doesNotThrow(() =>
    runScript("light", "", () => {
      throw new Error("blocked");
    }),
  );
});
