// Recognizes the filler pages Bing and Google send to clients they take for
// automated ones: a normal-looking page with a full list of results that have
// nothing to do with the search ("small kitchen design" listed river cruises).
//
// Live checks (2026-12) from data center addresses showed two kinds: pages
// about something else entirely, and pages about a single word of the query
// ("best soil for blueberries" listed the town of Best). `queryCoverage`,
// the share of the query's words the results mention, tells most of them
// apart. Real pages never scored below 0.40 (web) and 0.48 (images), filler
// pages mostly 0 and rarely above 0.33. The limits are set so that no real
// page is lost; a filler page that repeats several words still gets through.
// Real video pages go down to 0.06, because Bing also lists titles in other
// languages, so there only pages without any mention are rejected.
//
// Google's are about a single word: "symptoms of vitamin d deficiency" listed
// the symptoms of Ebola. They score 0.33 to 0.63, real ones 0.86 and more, but
// the same limit applies: a real page is worth more than a filler page.

import type { EngineResult } from "./types.ts";

const PLAIN_LETTERS: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  ı: "i",
};

/** Lowercase text without accents; "ü" and "ue" become the same. */
function foldText(text: string) {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[ßæœøłđðı]/gu, (letter) => PLAIN_LETTERS[letter] ?? letter)
    .replace(/([aou])e/gu, "$1");
}

/**
 * The consonants of a folded text, without doubles. Most misspellings keep
 * them: "brittney speers" and "Britney Spears" are both "brtn sprs".
 */
function consonants(folded: string) {
  return folded.replace(/[aeiouy]/gu, "").replace(/(.)\1+/gu, "$1");
}

// Words that say nothing about the topic. Unrelated pages often repeat one of
// them: "how does a refrigerator work" listed dictionary entries for "does".
// Pages about the right topic often leave them out: only two of them would be
// left of "Unterschied zwischen AHV und Pensionskasse".
const FILLER_WORDS = new Set(
  [
    "does have that this what when where which with from your should",
    "about between difference differences than versus",
    "eine einen einer nicht sind wird kann oder welche warum wann",
    "beim nach ohne über unterschied unterschiede zwischen",
    "dans pour avec quel quelle comment como para donde cuando come dove",
    "entre différence diferencia differenza",
  ].flatMap((line) => line.split(" ").map(foldText)),
);

/** Fewer results than this say too little about a page. */
const MIN_RESULTS_TO_JUDGE = 3;
/** Results of a long question rarely mention more of its words than this. */
const MAX_WORDS_EXPECTED = 4;
const MIN_CONSONANTS = 4;
/**
 * A number this long can be the topic itself, and pages may write it in
 * another way: "1984 book" lists "Nineteen Eighty-Four".
 */
const TOPIC_NUMBER = /^\p{N}{4,}$/u;

/** Highest coverage at which a web or image page counts as unrelated. */
const UNRELATED_COVERAGE = 1 / 3;

/**
 * How much of the query the results mention on average, from 0 to 1, or
 * undefined when that cannot be judged. Only words of four letters or more
 * count, and only their first five letters, so that inflected words still
 * match. Separators do not matter ("rtx5090" is "RTX 5090"). Queries in
 * scripts that do not separate words with spaces are never judged, nor is a
 * single word with a number that may be what the query is about.
 */
export function queryCoverage(query: string, results: EngineResult[]) {
  const parts =
    foldText(query)
      // Operators ("site:example.org") and excluded words.
      .replace(/(?<=^|\s)(?:-|\p{L}+:)\S+/gu, " ")
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const words = new Set(
    parts.filter(
      (word) =>
        word.length >= 4 && /\p{L}/u.test(word) && !FILLER_WORDS.has(word),
    ),
  );

  if (
    results.length < MIN_RESULTS_TO_JUDGE ||
    words.size === 0 ||
    (words.size === 1 && parts.some((part) => TOPIC_NUMBER.test(part))) ||
    ![...words].every((word) =>
      /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]+$/u.test(
        word,
      ),
    )
  ) {
    return undefined;
  }

  const terms = [...words].map((word) => ({
    stem: word.slice(0, 5),
    sound: consonants(word),
  }));
  const expected = Math.min(terms.length, MAX_WORDS_EXPECTED);
  let mentioned = 0;

  for (const result of results) {
    const text = foldText(
      `${result.title} ${result.snippet ?? ""} ${result.url} ${result.imageUrl ?? ""}`,
    ).replace(/[^\p{L}\p{N}]+/gu, "");
    const sound = consonants(text);
    const matches = terms.filter(
      (term) =>
        text.includes(term.stem) ||
        (term.sound.length >= MIN_CONSONANTS && sound.includes(term.sound)),
    ).length;

    mentioned += Math.min(matches, expected);
  }

  return mentioned / (results.length * expected);
}

/**
 * True when the results are about something other than the query. `limit` is
 * the highest coverage that still counts as unrelated; with 0, a single
 * mention is enough to keep the page.
 */
export function isUnrelatedPage(
  query: string,
  results: EngineResult[],
  limit = UNRELATED_COVERAGE,
) {
  const coverage = queryCoverage(query, results);
  return coverage !== undefined && coverage <= limit;
}
