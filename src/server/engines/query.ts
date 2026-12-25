// Reading the user's query and language, shared by the engines.

/**
 * Quotes bang commands ("!w rust"). DuckDuckGo and Brave answer them with a
 * redirect to the other site, which would count as an engine failure and
 * suspend the engine for everybody. Quoted, the word is searched for.
 */
export function quoteBangs(query: string) {
  return query.replace(/(?<=^|\s)![\p{L}\p{N}][^\s"']*/gu, "'$&'");
}

/**
 * Language and country of a tag such as "de", "de-CH" or "zh-Hant-TW".
 * The country is uppercase ISO 3166, with "UK" read as "GB".
 */
export function splitLanguage(language: string | undefined): {
  base: string;
  country?: string;
} {
  const [base = "", ...subtags] = (language ?? "").trim().split(/[-_]/u);
  const country = subtags
    .reverse()
    .find((part) => /^[a-z]{2}$/iu.test(part))
    ?.toUpperCase();

  return {
    base: base.toLowerCase(),
    country: country === "UK" ? "GB" : country,
  };
}
