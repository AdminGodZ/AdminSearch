import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

const { createDefaultPreferences, engineGroupKeys } = await import(
  "../src/features/settings/lib/preferences.ts"
);
const { ROUTE_CLIENT_MESSAGE_NAMESPACES } = await import(
  "../src/i18n/client-messages.ts"
);

const components = new URL(
  "../src/features/settings/components/",
  import.meta.url,
);
const [sections, rows, page, ...languages] = await Promise.all(
  [
    new URL("settings-sections.tsx", components),
    new URL("setting-rows.tsx", components),
    new URL("settings-page-client.tsx", components),
    new URL("../messages/en.json", import.meta.url),
    new URL("../messages/de.json", import.meta.url),
  ].map((file) => readFile(file, "utf8")),
);
const messages = languages.map((text) => JSON.parse(text));
const answers = [
  ...sections
    .match(/const answers = \[(?<list>[^\]]*)\]/u)
    .groups.list.matchAll(/"(\w+)"/gu),
].map(([, answer]) => answer);

test("every setting can be changed on the settings page", () => {
  const offered = new Set([
    ...answers,
    ...[...sections.matchAll(/\bsetting="(\w+)"/gu)].map(([, key]) => key),
    ...[...`${sections}${rows}`.matchAll(/save\(\{ (\w+)/gu)].map(
      ([, key]) => key,
    ),
    // One menu for the site icons and who provides them.
    ...(/showFavicons: true, faviconResolver: value/u.test(sections)
      ? ["showFavicons", "faviconResolver"]
      : []),
  ]);

  assert.deepEqual(
    [...offered].sort(),
    Object.keys(createDefaultPreferences().settings).sort(),
  );
});

test("every setting, section and engine group has its texts", () => {
  assert.ok(ROUTE_CLIENT_MESSAGE_NAMESPACES.settings.includes("Settings"));
  const keys = [
    ...[...sections.matchAll(/messageKey="([\w.]+)"/gu)].map(
      ([, key]) => `${key}Label`,
    ),
    ...answers.flatMap((answer) => [
      `answers.${answer}Label`,
      `answers.${answer}Description`,
      `answers.${answer}Example`,
    ]),
    ...[...page.matchAll(/<Section id="(\w+)"/gu)].map(
      ([, id]) => `${id}.title`,
    ),
    ...engineGroupKeys.map((group) => `engineGroups.${group}`),
  ];
  assert.ok(keys.length > 40, String(keys.length));

  for (const { Settings } of messages) {
    for (const key of keys) {
      const text = key
        .split(".")
        .reduce((part, name) => part?.[name], Settings);
      assert.equal(typeof text, "string", key);
    }
  }
});
