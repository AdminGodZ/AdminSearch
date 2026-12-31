// Public query-completion endpoints, one adapter per selectable provider.
//
// Each adapter builds a URL on a fixed, allowlisted HTTPS host and parses
// that provider's documented or long-standing public response shape. No
// adapter sends cookies, tokens, client headers or anything beyond the typed
// query and an optional hint of the language, for Google also of the country.
// There is no fallback between providers: a query only ever goes to the
// provider the user selected.

import {
  type AutocompleteProviderId,
  autocompleteProviders,
} from "../../settings/lib/provider-options.ts";

export type { AutocompleteProviderId };

/** Longest single suggestion we pass to the browser. */
export const AUTOCOMPLETE_MAX_SUGGESTION_LENGTH = 200;
/** Upstream array items inspected before giving up on a payload. */
const MAX_INSPECTED_ITEMS = 50;

const supportedLanguages = ["en", "de", "fr", "es", "it"] as const;
type SupportedLanguage = (typeof supportedLanguages)[number];

const defaultRegions: Record<SupportedLanguage, string> = {
  en: "US",
  de: "DE",
  fr: "FR",
  es: "ES",
  it: "IT",
};

const startpageLanguageNames: Record<SupportedLanguage, string> = {
  en: "english",
  de: "deutsch",
  fr: "francais",
  es: "espanol",
  it: "italiano",
};

export type AutocompleteLocale = {
  language: SupportedLanguage;
  region: string;
};

/**
 * Maps the search-language preference ("auto", "en", "de-CH", ...) to a
 * language hint. Unknown values yield no hint rather than a guessed one.
 */
export function resolveAutocompleteLocale(
  value: string | undefined,
): AutocompleteLocale | undefined {
  const match = /^([a-z]{2})(?:-([A-Z]{2}))?$/.exec(value ?? "");

  if (!match) {
    return undefined;
  }

  const language = match[1] as SupportedLanguage;

  if (!supportedLanguages.includes(language)) {
    return undefined;
  }

  return { language, region: match[2] ?? defaultRegions[language] };
}

/** What the visitor chose, or else what their browser and address tell. */
export type AutocompleteVisitor = {
  /** Two lowercase letters. */
  country?: string;
  /** A tag such as "de" or "pt-BR". */
  language?: string;
};

type ProviderAdapter = {
  hosts: readonly string[];
  /** Answers only clients that connect like a browser. */
  browserOnly?: boolean;
  buildUrl: (
    query: string,
    locale: AutocompleteLocale | undefined,
    visitor: AutocompleteVisitor | undefined,
  ) => URL;
  parse: (payload: unknown) => unknown[];
};

function createUrl(base: string, params: Record<string, string | undefined>) {
  const url = new URL(base);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }

  return url;
}

/** OpenSearch suggestions: `[query, [completion, ...], ...]`. */
function parseOpenSearch(payload: unknown) {
  return Array.isArray(payload) && Array.isArray(payload[1]) ? payload[1] : [];
}

function readStringField(value: unknown, field: string) {
  return value && typeof value === "object" && field in value
    ? (value as Record<string, unknown>)[field]
    : undefined;
}

/** DuckDuckGo: OpenSearch with `type=list`, `[{ phrase }]` otherwise. */
function parseDuckDuckGo(payload: unknown) {
  if (Array.isArray(payload) && payload.every((item) => !Array.isArray(item))) {
    const phrases = payload.map((item) => readStringField(item, "phrase"));

    if (phrases.some((phrase) => typeof phrase === "string")) {
      return phrases;
    }
  }

  return parseOpenSearch(payload);
}

/** Qwant: `{ status: "success", data: { items: [{ value }] } }`. */
function parseQwant(payload: unknown) {
  if (readStringField(payload, "status") !== "success") {
    return [];
  }

  const items = readStringField(readStringField(payload, "data"), "items");
  return Array.isArray(items)
    ? items.map((item) => readStringField(item, "value"))
    : [];
}

export const autocompleteAdapters: Record<
  AutocompleteProviderId,
  ProviderAdapter
> = {
  bing: {
    hosts: ["www.bing.com"],
    buildUrl: (query, locale) =>
      createUrl("https://www.bing.com/osjson.aspx", {
        query,
        mkt: locale ? `${locale.language}-${locale.region}` : undefined,
      }),
    parse: parseOpenSearch,
  },
  brave: {
    hosts: ["search.brave.com"],
    // Any other client gets HTTP 429, whatever its headers say.
    browserOnly: true,
    buildUrl: (query) =>
      createUrl("https://search.brave.com/api/suggest", { q: query }),
    parse: parseOpenSearch,
  },
  duckduckgo: {
    hosts: ["duckduckgo.com"],
    buildUrl: (query, locale) =>
      createUrl("https://duckduckgo.com/ac/", {
        q: query,
        type: "list",
        kl: locale
          ? `${locale.region.toLowerCase()}-${locale.language}`
          : undefined,
      }),
    parse: parseDuckDuckGo,
  },
  google: {
    hosts: ["suggestqueries.google.com"],
    // Without a country, Google takes the one the server is in.
    buildUrl: (query, locale, visitor) =>
      createUrl("https://suggestqueries.google.com/complete/search", {
        client: "firefox",
        ie: "utf-8",
        oe: "utf-8",
        q: query,
        hl: locale?.language ?? visitor?.language,
        gl: visitor?.country,
      }),
    parse: parseOpenSearch,
  },
  kagi: {
    hosts: ["kagi.com"],
    buildUrl: (query) =>
      createUrl("https://kagi.com/api/autosuggest", { q: query }),
    parse: parseOpenSearch,
  },
  qwant: {
    hosts: ["api.qwant.com"],
    buildUrl: (query, locale) =>
      createUrl("https://api.qwant.com/v3/suggest", {
        q: query,
        version: "2",
        locale: locale ? `${locale.language}_${locale.region}` : undefined,
      }),
    parse: parseQwant,
  },
  startpage: {
    hosts: ["www.startpage.com"],
    buildUrl: (query, locale) =>
      createUrl("https://www.startpage.com/osuggestions", {
        q: query,
        lui: locale ? startpageLanguageNames[locale.language] : undefined,
      }),
    parse: parseOpenSearch,
  },
  wikipedia: {
    hosts: supportedLanguages.map((language) => `${language}.wikipedia.org`),
    buildUrl: (query, locale) =>
      createUrl(`https://${locale?.language ?? "en"}.wikipedia.org/w/api.php`, {
        action: "opensearch",
        format: "json",
        formatversion: "2",
        namespace: "0",
        limit: "10",
        search: query,
      }),
    parse: parseOpenSearch,
  },
};

export function isAutocompleteProvider(
  value: unknown,
): value is AutocompleteProviderId {
  return (
    typeof value === "string" &&
    (autocompleteProviders as readonly string[]).includes(value)
  );
}

/** Builds the upstream URL and refuses anything off the provider's hosts. */
export function buildAutocompleteUrl(
  provider: AutocompleteProviderId,
  query: string,
  locale?: AutocompleteLocale,
  visitor?: AutocompleteVisitor,
) {
  const adapter = autocompleteAdapters[provider];
  const url = adapter.buildUrl(query, locale, visitor);

  if (
    url.protocol !== "https:" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    !adapter.hosts.includes(url.hostname)
  ) {
    throw new Error(`Refusing autocomplete URL outside ${provider} hosts`);
  }

  return url;
}

// C0/C1 controls, zero-width and bidi formatting characters.
function isUnsafeCodePoint(codePoint: number) {
  return (
    codePoint <= 0x1f ||
    (codePoint >= 0x7f && codePoint <= 0x9f) ||
    (codePoint >= 0x200b && codePoint <= 0x200f) ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2066 && codePoint <= 0x2069) ||
    codePoint === 0xfeff
  );
}

export function cleanSuggestion(value: unknown) {
  if (typeof value !== "string") {
    return undefined;
  }

  let replaced = "";

  for (const character of value) {
    replaced += isUnsafeCodePoint(character.codePointAt(0) ?? 0)
      ? " "
      : character;
  }

  const cleaned = replaced.replace(/\s+/g, " ").trim();

  return cleaned && cleaned.length <= AUTOCOMPLETE_MAX_SUGGESTION_LENGTH
    ? cleaned
    : undefined;
}

/**
 * Parses a provider payload into at most `maxSuggestions` unique, cleaned
 * strings. Echoes of the typed query and malformed items are dropped.
 */
export function parseAutocompleteSuggestions(
  provider: AutocompleteProviderId,
  payload: unknown,
  query: string,
  maxSuggestions: number,
) {
  let items: unknown[];

  try {
    items = autocompleteAdapters[provider].parse(payload);
  } catch {
    return [];
  }

  const queryKey = query.trim().replace(/\s+/g, " ").toLowerCase();
  const seen = new Set<string>([queryKey]);
  const suggestions: string[] = [];

  for (const item of items.slice(0, MAX_INSPECTED_ITEMS)) {
    if (suggestions.length >= maxSuggestions) {
      break;
    }

    const suggestion = cleanSuggestion(item);
    const key = suggestion?.toLowerCase();

    if (suggestion && key && !seen.has(key)) {
      seen.add(key);
      suggestions.push(suggestion);
    }
  }

  return suggestions;
}
