export const autocompleteProviders = [
  "bing",
  "brave",
  "duckduckgo",
  "google",
  "kagi",
  "qwant",
  "startpage",
  "wikipedia",
] as const;

export type AutocompleteProviderId = (typeof autocompleteProviders)[number];

export const faviconResolvers = [
  "google",
  "duckduckgo",
  "kagi",
  "yandex",
] as const;
