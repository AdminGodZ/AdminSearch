import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { mergeProviderFailures } from "../src/features/search/lib/provider-failures.ts";

test("provider failures survive pagination without duplicate warnings", () => {
  assert.deepEqual(
    mergeProviderFailures(
      [
        { engine: "DuckDuckGo", reason: "CAPTCHA" },
        { engine: "Brave", reason: "Too many requests" },
      ],
      [
        { engine: " duckduckgo ", reason: " captcha " },
        { engine: "Startpage", reason: "Suspended" },
      ],
    ),
    [
      { engine: "DuckDuckGo", reason: "CAPTCHA" },
      { engine: "Brave", reason: "Too many requests" },
      { engine: "Startpage", reason: "Suspended" },
    ],
  );
});

test("successful result pages do not render a partial-provider warning", async () => {
  const [componentSource, englishMessages, germanMessages] = await Promise.all([
    readFile(
      new URL(
        "../src/features/search/components/search-page-client.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(new URL("../messages/en.json", import.meta.url), "utf8"),
    readFile(new URL("../messages/de.json", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(componentSource, /partialResults/u);
  assert.doesNotMatch(englishMessages, /"partialResults/u);
  assert.doesNotMatch(germanMessages, /"partialResults/u);
  // An empty page still says that the engines failed and what to do.
  assert.match(componentSource, /\? "providersUnavailable"/u);
  assert.match(componentSource, /t\(`\$\{reason\}Description`\)/u);
  assert.match(englishMessages, /"providersUnavailableDescription"/u);
  assert.match(germanMessages, /"providersUnavailableDescription"/u);
});
