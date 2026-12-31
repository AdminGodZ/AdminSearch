import { calculate } from "./calculate.ts";
import { type Conversion, findUnits, type Quantity } from "./units.ts";

export type AskedConversion = Partial<Conversion> & { amount?: number };

const AMOUNT = "-?\\d[\\d.,]*(?:[ -]\\d+\\/\\d+|\\/\\d+)?";
const UNIT = "[\\p{L}°\"'′″][\\p{L}\\d°/²³^.\"'′″ -]*?";
const INTO =
  "to|in|into|as|nach|zu|=|are how many|is how many|sind wie ?viele?";
const AFTER = "converter|conversion|calculator|umrechner|umrechnen|rechner|um";

const PATTERNS = [
  new RegExp(
    `^(?:(?:convert|what is|what's|how much is|was ist|was sind|wie ?viel ist|wie ?viel sind|rechne) )?(?:(?<amount>${AMOUNT}|a|an|one|ein|eine|einen) ?)??(?<from>${UNIT}) (?:${INTO}) (?<to>${UNIT})(?: (?:${AFTER}))?$`,
    "iu",
  ),
  new RegExp(
    `^how (?:many|much) (?<to>${UNIT}) (?:(?:are|is)(?: there)? )?(?:in|per|equals?|make) (?:(?<amount>${AMOUNT}|a|an|one|the) ?)?(?<from>${UNIT})$`,
    "iu",
  ),
  new RegExp(
    `^wie ?viele? (?<to>${UNIT}) (?:sind|ist|hat|haben|ergeben|entsprechen)(?: in)? (?<amount>${AMOUNT}|ein|eine|einem|einer|einen) ?(?<from>${UNIT})$`,
    "iu",
  ),
];
/** 5 ft 11 in, 5'11" or 5 foot 11, which people are tall. */
const FEET_AND_INCHES = new RegExp(
  `^(?<feet>\\d{1,2}) ?(?:ft|feet|foot|'|′) ?(?<inches>\\d{1,2}(?:\\.\\d+)?) ?(?:in|inch|inches|"|''|″)? (?:${INTO}) (?<to>${UNIT})(?: (?:${AFTER}))?$`,
  "iu",
);

const CONVERTER =
  /^(?:units? (?:converter|conversions?|calculator)|convert units|metric (?:converter|conversion)|conversion calculator|einheiten ?(?:umrechner|rechner|umrechnen))$/iu;
const KINDS: [RegExp, Quantity][] = [
  [/^(?:length|distance)$|^läng/iu, "length"],
  [/^(?:weight|mass)$|^gewicht|^masse/iu, "mass"],
  [/^temp/iu, "temperature"],
  [/^volume?/iu, "volume"],
  [/^area$|^fläch/iu, "area"],
  [/^speed$|^geschwindigkeit/iu, "speed"],
  [/^time$|^zeit/iu, "time"],
  [/^(?:data|data storage|file size)$|^daten/iu, "data"],
  [/^energ/iu, "energy"],
  [/^power$|^leistung/iu, "power"],
  [/^pressure$|^druck/iu, "pressure"],
  [/^angle$|^winkel/iu, "angle"],
  [/^frequen/iu, "frequency"],
  [/^fuel|^verbrauch/iu, "fuel"],
];
const KIND_CONVERTER =
  /^([\p{L} ]+?)(?: (?:unit )?(?:converter|conversion)|(?:s|en)?[ -]?(?:umrechner|umrechnen))$/iu;

function readAmount(text: string | undefined, locale?: string) {
  if (!text || /^\p{L}/u.test(text)) return 1;
  // "1 1/2" is one and a half.
  return calculate(text.replace(/(?<=\d)[ -](?=\d)/u, "+"), { locale });
}

/** The units that a search wants to change into each other. */
export function findConversion(
  query: string,
  locale?: string,
): AskedConversion | undefined {
  if (CONVERTER.test(query)) return {};

  const height = FEET_AND_INCHES.exec(query)?.groups;
  if (height) {
    const units = findUnits("ft", height.to);
    if (units)
      return {
        ...units,
        amount: Number(height.feet) + Number(height.inches) / 12,
      };
  }

  for (const pattern of PATTERNS) {
    const { amount, from, to } = pattern.exec(query)?.groups ?? {};
    const units = from && to ? findUnits(from, to) : undefined;
    const number = units && readAmount(amount, locale);
    if (units && number !== undefined) return { ...units, amount: number };
  }

  const kind = KIND_CONVERTER.exec(query)?.[1];
  const quantity = kind && KINDS.find(([name]) => name.test(kind))?.[1];
  return quantity ? { quantity } : undefined;
}
