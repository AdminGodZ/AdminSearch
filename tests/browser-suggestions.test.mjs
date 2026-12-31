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

const { createBrowserSuggestions } = await import(
  "../src/features/search/server/browser-suggestions.ts"
);
const { resolveOrigin, resolveVisitor } = await import(
  "../src/server/visitor.ts"
);
const { GET } = await import("../src/app/opensearch.xml/route.ts");

test("browsers get the input back as typed, and a score for each suggestion", () => {
  const suggestions = Array.from({ length: 10 }, (_, index) => `s${index}`);
  const [input, list, , , { "google:suggestrelevance": scores }] =
    createBrowserSuggestions("Raspberry  pi ", suggestions);

  assert.equal(input, "Raspberry  pi ");
  assert.deepEqual(list, suggestions);
  // Chromium ignores scores that are not as many as the suggestions.
  assert.equal(scores.length, suggestions.length);
  assert.deepEqual(
    scores,
    scores.toSorted((left, right) => right - left),
  );
  assert.equal(new Set(scores).size, scores.length);
  // The typed text has 1300. It has to stay the first.
  assert.ok(scores[0] < 1300);
  assert.deepEqual(createBrowserSuggestions("x", []).at(1), []);
});

test("the settings, then the address, then the browser tell the country", () => {
  const resolve = (locale, headers) =>
    resolveVisitor(locale, new Headers(headers));

  assert.deepEqual(
    resolve("de-CH", { "cf-ipcountry": "NL", "accept-language": "fr" }),
    { country: "ch", language: "de-CH" },
  );
  assert.deepEqual(
    resolve("auto", { "cf-ipcountry": "CH", "accept-language": "en-US,en" }),
    { country: "ch", language: "en-US" },
  );
  assert.deepEqual(resolve("de", { "x-vercel-ip-country": "AT" }), {
    country: "at",
    language: "de",
  });
  assert.deepEqual(
    resolve("auto", { "accept-language": "de-CH,de;q=0.9,en;q=0.8" }),
    { country: "ch", language: "de-CH" },
  );
  // Most English browsers say so, wherever they are.
  assert.deepEqual(resolve("auto", { "accept-language": "en-US,en;q=0.9" }), {
    country: undefined,
    language: "en-US",
  });

  for (const country of ["XX", "T1", "", "CHE", "c&"]) {
    assert.deepEqual(
      resolve("auto", { "cf-ipcountry": country, "accept-language": "*" }),
      { country: undefined, language: undefined },
      country,
    );
  }
});

test("the description for browsers has the address that the visitor sees", async () => {
  const response = GET(
    new Request("http://0.0.0.0:3000/opensearch.xml", {
      headers: { host: "search.example.org", "x-forwarded-proto": "https" },
    }),
  );
  const text = await response.text();

  assert.match(
    response.headers.get("content-type"),
    /^application\/opensearchdescription\+xml/u,
  );
  assert.ok(
    text.includes(
      '<Url type="text/html" template="https://search.example.org/search?q={searchTerms}"/>',
    ),
  );
  assert.ok(
    text.includes(
      '<Url type="application/x-suggestions+json" template="https://search.example.org/api/autocomplete?format=opensearch&amp;q={searchTerms}"/>',
    ),
  );
  assert.doesNotMatch(text, /0\.0\.0\.0/u);

  const layout = await readFile(new URL("app/layout.tsx", sourceRoot), "utf8");
  assert.match(
    layout,
    /<link\s+rel="search"\s+type="application\/opensearchdescription\+xml"[^>]*href="\/opensearch\.xml"/u,
  );
});

test("an address that is none is not repeated", () => {
  const resolve = (headers) => resolveOrigin(new Headers(headers));

  assert.equal(resolve({ host: "localhost" }), "http://localhost");
  assert.equal(resolve({ host: "[::1]:3000" }), "http://[::1]:3000");
  assert.equal(
    resolve({
      host: "app:3000",
      "x-forwarded-host": "search.example.org, proxy",
      "x-forwarded-proto": "https,http",
    }),
    "https://search.example.org",
  );

  for (const host of ['a"b', "a&b", "a/b", "a b", "<a>", ""]) {
    assert.equal(resolve({ host }), undefined, host);
  }
});
