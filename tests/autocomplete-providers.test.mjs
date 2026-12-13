import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  AUTOCOMPLETE_MAX_SUGGESTION_LENGTH,
  autocompleteAdapters,
  buildAutocompleteUrl,
  cleanSuggestion,
  isAutocompleteProvider,
  parseAutocompleteSuggestions,
  resolveAutocompleteLocale,
} from "../src/features/search/server/autocomplete-providers.ts";
import { autocompleteProviders } from "../src/features/settings/lib/provider-options.ts";

const expectedHosts = {
  bing: "www.bing.com",
  brave: "search.brave.com",
  duckduckgo: "duckduckgo.com",
  google: "suggestqueries.google.com",
  kagi: "kagi.com",
  qwant: "api.qwant.com",
  startpage: "www.startpage.com",
  wikipedia: "en.wikipedia.org",
};

test("every selectable provider has an adapter, including Bing, Brave, DuckDuckGo and Startpage", () => {
  for (const provider of ["bing", "brave", "duckduckgo", "startpage"]) {
    assert.ok(autocompleteProviders.includes(provider), provider);
  }

  assert.deepEqual(
    Object.keys(autocompleteAdapters).sort(),
    [...autocompleteProviders].sort(),
  );
});

test("provider URLs use fixed HTTPS hosts and carry only the query and a language hint", () => {
  const query = "a&b=c #ü/../x";

  for (const provider of autocompleteProviders) {
    const url = buildAutocompleteUrl(provider, query);

    assert.equal(url.protocol, "https:", provider);
    assert.equal(url.hostname, expectedHosts[provider], provider);
    assert.equal(url.port, "", provider);
    assert.equal(url.hash, "", provider);
    assert.ok(
      [...url.searchParams.values()].includes(query),
      `${provider} carries the query verbatim as one parameter`,
    );
    assert.equal(
      [...url.searchParams.values()].filter((value) => value === query).length,
      1,
    );
  }
});

test("language hints come from a fixed table and never change the host outside the allowlist", () => {
  assert.equal(resolveAutocompleteLocale("auto"), undefined);
  assert.equal(resolveAutocompleteLocale(undefined), undefined);
  assert.equal(resolveAutocompleteLocale("xx"), undefined);
  assert.equal(resolveAutocompleteLocale("en.evil.example"), undefined);
  assert.equal(resolveAutocompleteLocale("de-ch"), undefined);
  assert.deepEqual(resolveAutocompleteLocale("en"), {
    language: "en",
    region: "US",
  });
  assert.deepEqual(resolveAutocompleteLocale("de-CH"), {
    language: "de",
    region: "CH",
  });

  const german = resolveAutocompleteLocale("de-CH");
  assert.equal(
    buildAutocompleteUrl("wikipedia", "münch", german).hostname,
    "de.wikipedia.org",
  );
  assert.equal(
    buildAutocompleteUrl("google", "münch", german).searchParams.get("hl"),
    "de",
  );
  assert.equal(
    buildAutocompleteUrl("bing", "münch", german).searchParams.get("mkt"),
    "de-CH",
  );
  assert.equal(
    buildAutocompleteUrl("duckduckgo", "münch", german).searchParams.get("kl"),
    "ch-de",
  );
  assert.equal(
    buildAutocompleteUrl("qwant", "münch", german).searchParams.get("locale"),
    "de_CH",
  );
  assert.equal(
    buildAutocompleteUrl("startpage", "münch", german).searchParams.get("lui"),
    "deutsch",
  );

  for (const provider of autocompleteProviders) {
    for (const locale of ["en", "de", "fr", "es", "it", "en-US", "de-CH"]) {
      const url = buildAutocompleteUrl(
        provider,
        "query",
        resolveAutocompleteLocale(locale),
      );
      assert.ok(
        autocompleteAdapters[provider].hosts.includes(url.hostname),
        `${provider}/${locale}`,
      );
    }
  }
});

test("provider ids are validated without fallbacks", () => {
  assert.equal(isAutocompleteProvider("google"), true);
  assert.equal(isAutocompleteProvider("searxng"), false);
  assert.equal(isAutocompleteProvider("__proto__"), false);
  assert.equal(isAutocompleteProvider(undefined), false);
});

test("OpenSearch payloads are parsed, cleaned, de-duplicated and capped", () => {
  const payload = [
    "privacy se",
    [
      "privacy settings",
      "Privacy Settings",
      "privacy se",
      "  privacy\u0000 ‮search  ",
      42,
      null,
      { phrase: "object" },
      "",
      "x".repeat(AUTOCOMPLETE_MAX_SUGGESTION_LENGTH + 1),
      "privacy seal",
      "privacy security",
    ],
  ];

  assert.deepEqual(
    parseAutocompleteSuggestions("bing", payload, " Privacy  SE ", 3),
    ["privacy settings", "privacy search", "privacy seal"],
  );
});

test("provider specific shapes are parsed and malformed payloads yield nothing", () => {
  assert.deepEqual(
    parseAutocompleteSuggestions(
      "duckduckgo",
      [{ phrase: "rust lang" }, { phrase: 3 }, { phrase: "rust book" }],
      "rust",
      8,
    ),
    ["rust lang", "rust book"],
  );
  assert.deepEqual(
    parseAutocompleteSuggestions(
      "duckduckgo",
      ["rust", ["rust lang"]],
      "rust",
      8,
    ),
    ["rust lang"],
  );
  assert.deepEqual(
    parseAutocompleteSuggestions(
      "qwant",
      {
        status: "success",
        data: { items: [{ value: "münchen" }, { value: 1 }, "bad"] },
      },
      "münch",
      8,
    ),
    ["münchen"],
  );
  assert.deepEqual(
    parseAutocompleteSuggestions(
      "qwant",
      { status: "error", data: { items: [{ value: "x" }] } },
      "q",
      8,
    ),
    [],
  );

  for (const provider of autocompleteProviders) {
    for (const payload of [
      null,
      undefined,
      "string",
      42,
      {},
      [],
      ["q"],
      ["q", "not a list"],
      ["q", { 0: "x" }],
      { data: null },
    ]) {
      assert.deepEqual(
        parseAutocompleteSuggestions(provider, payload, "q", 8),
        [],
        `${provider} ${JSON.stringify(payload)}`,
      );
    }
  }
});

test("suggestion cleaning keeps text and strips control and bidi characters", () => {
  assert.equal(cleanSuggestion("  a\tb\n c "), "a b c");
  assert.equal(cleanSuggestion("​⁦x⁩"), "x");
  assert.equal(cleanSuggestion("日本語 検索"), "日本語 検索");
  assert.equal(cleanSuggestion("\u0000"), undefined);
  assert.equal(cleanSuggestion(5), undefined);
});

test("autocomplete code no longer references the SearXNG backend", () => {
  for (const file of [
    "src/app/api/autocomplete/route.ts",
    "src/features/search/server/autocomplete-providers.ts",
    "src/features/search/server/autocomplete-service.ts",
    "src/features/search/lib/autocomplete-client.ts",
    "src/features/search/components/use-autocomplete.ts",
    "src/features/settings/lib/provider-options.ts",
  ]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /searx|\/autocompleter\b/i, file);
  }
});
