import { isNumberLookup } from "../../search/lib/calculator-query.ts";
import { calculate } from "./calculate.ts";

const BEFORE =
  /^(?:what(?:'s|’s| is| are)|whats|how much is|calculate|solve|was (?:ist|sind|gibt|ergibt)|wie ?viel (?:ist|sind|gibt|ergibt)|berechne|rechne|=)\s+/iu;
const AFTER = /\s*(?:=|\bequals|\bis|\bist|\bergibt)\s*\??$/iu;

/** Words between numbers, and the signs for them. */
const WORDS: [RegExp, string][] = [
  // "20% off 50" is 40.
  [/^([\d.,]+) ?(?:%|percent) off ([\d.,]+)$/iu, "$2 - $1%"],
  [
    /(?<=\d) ?(?:%|percent|per cent|prozent) (?:of|von|aus) (?=[\d(])/giu,
    "% * ",
  ],
  [/(?<=\d) ?(?:percent|per cent|prozent)(?![a-zäöüß])/giu, "%"],
  [/(?:the )?square root of |(?:die )?(?:quadrat)?wurzel (?:aus|von) /giu, "√"],
  [/(?<=[\d)!%]) (?:plus|und) (?=[-\d(√])/giu, " + "],
  [/(?<=[\d)!%]) minus (?=[-\d(√])/giu, " - "],
  [/(?<=[\d)!%]) (?:times|mal|multiplied by) (?=[-\d(√])/giu, " * "],
  [
    /(?<=[\d)!%]) (?:(?:divided|geteilt) (?:by|durch)|durch) (?=[-\d(√])/giu,
    " / ",
  ],
  [/(?<=[\d)]) (?:to the power of|hoch) (?=[-\d(])/giu, "^"],
  [/(?<=[\d)]) (?:squared|zum quadrat)/giu, "^2"],
  [/(?<=[\d)]) cubed/giu, "^3"],
];

/** Searched for as they are, not for what they come to. */
const NOT_CALCULATED = new Set([
  "1/6",
  "3/11",
  "4/20",
  "7/11",
  "7/7",
  "9/11",
  "10/7",
  "11/9",
  "24/7",
  "50/50",
]);

/** The calculation that a search asks for, written with signs. */
export function findCalculation(query: string, locale?: string) {
  const plain = query.replace(BEFORE, "").replace(AFTER, "");
  // "5 x 3 =" is one, but "20 x 30" is a size.
  const isAsked = plain !== query;
  let text = isAsked ? plain.replace(/(?<=\d) ?x ?(?=\d)/giu, " * ") : plain;
  for (const [words, signs] of WORDS) text = text.replace(words, signs);

  if (
    !/[-+*/^%!(×÷√²³]/u.test(text) ||
    NOT_CALCULATED.has(query) ||
    isNumberLookup(query) ||
    // "E-2" is a visa or a road.
    /^[a-z]+ ?-? ?\d+$/iu.test(text)
  )
    return;
  return calculate(text, { locale }) === undefined ? undefined : text;
}
