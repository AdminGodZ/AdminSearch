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

const { getSearxngBaseUrl, readIntegerEnv } = await import(
  "../src/server/env.ts"
);
const { applySearchPreferenceDefaults, normalizeSearchTimeRange } =
  await import("../src/features/search/lib/url-state.ts");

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

test("the SearXNG base URL drops trailing slashes and ignores empty values", () => {
  assert.equal(
    withEnv("SEARXNG_INTERNAL_URL", "http://searxng:8080//", getSearxngBaseUrl),
    "http://searxng:8080",
  );
  assert.equal(
    withEnv("SEARXNG_INTERNAL_URL", "", getSearxngBaseUrl),
    "http://127.0.0.1:8080",
  );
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
