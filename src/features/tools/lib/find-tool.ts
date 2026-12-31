import { type Hsv, parseColor } from "./color.ts";
import { DURATION, parseDuration } from "./duration.ts";
import { findCalculation } from "./find-calculation.ts";
import { type AskedConversion, findConversion } from "./find-conversion.ts";
import type { Instrument } from "./pitch.ts";
import { parseDice } from "./random.ts";
import type { BreathingPattern } from "./rhythm.ts";

/** Something small that runs in the browser of the reader. */
export type Tool =
  /** Starts by itself if the search says how long. */
  | { id: "timer"; seconds?: number }
  | { id: "stopwatch" }
  | { id: "color"; color?: Hsv }
  | { id: "random"; from?: number; to?: number }
  | { id: "coin" }
  /** The sides of each die. */
  | { id: "dice"; dice?: number[] }
  | { id: "wheel"; isYesOrNo?: boolean }
  | { id: "dreidel" }
  | { id: "metronome"; bpm?: number }
  | { id: "tuner"; instrument?: Instrument }
  | { id: "breathing"; pattern?: BreathingPattern }
  /** The calculation comes with its result. */
  | { id: "calculator"; calculation?: string }
  | ({ id: "converter" } & AskedConversion)
  | { id: "elements" }
  | { id: "ticTacToe" }
  | { id: "snake" }
  | { id: "minesweeper" }
  | { id: "memory" }
  | { id: "solitaire" }
  | { id: "blockBreaker" }
  | { id: "colorTiles" };

export type ToolId = Tool["id"];

/** Words around a tool that say nothing about it. */
const AROUND = "online|google|free|please|kostenlos|gratis|bitte";
const ARTICLE = "a|an|the|my|ein|eine|einen|den|die";

type Groups = Record<string, string | undefined>;
const NOTHING: Groups = {};

/** A pattern for the whole search. Spaces stand for any space. */
function whole(source: string) {
  const pattern = new RegExp(
    `^(?:(?:${AROUND}) )*(?:${source})(?: (?:${AROUND}))*$`,
    "iu",
  );
  return (query: string): Groups | undefined => {
    const match = pattern.exec(query);
    return match ? { ...match.groups } : undefined;
  };
}

const TIMER_NAME =
  "timer|countdown(?: timer)?|(?:egg|kitchen) timer|eieruhr|küchentimer|kurzzeitwecker";
const TIMER_START = `(?:(?:set|start|stell|stelle|starte) )?(?:(?:${ARTICLE}) )?`;
const TIMERS = [
  whole(
    `${TIMER_START}(?:${TIMER_NAME})(?: (?:for|to|of|at|auf|für|von|mit|with))? (?<time>${DURATION})`,
  ),
  whole(`${TIMER_START}(?<time>${DURATION})[ -](?:${TIMER_NAME})`),
  // "timer 5" is five minutes.
  whole(`${TIMER_START}timer (?<minutes>\\d{1,2})`),
];
const PLAIN_TIMER = whole(
  `${TIMER_START}(?:countdown )?timer(?: (?:stellen|starten))?`,
);

const STOPWATCH = whole(
  `(?:(?:start|starte) )?(?:(?:${ARTICLE}) )?(?:stop ?watch|stoppuhr)(?: starten)?`,
);

const COIN = whole(
  [
    `(?:flip|toss|throw)(?:ing)?(?: (?:${ARTICLE}))? coins?`,
    "coin ?(?:flip|toss)(?:per)?(?: (?:simulator|generator))?",
    "heads or tails",
    `(?:(?:${ARTICLE}) )?münz(?:en? werfen|wurf)`,
    `wirf (?:${ARTICLE}) münze`,
    "kopf oder zahl",
  ].join("|"),
);

const DIE = "\\d{0,2}[dw]\\d{1,3}";
const DICE = [
  // "2d6" says enough, "d20" alone could be many things.
  whole("(?<dice>\\d{1,2}[dw]\\d{1,3})"),
  whole(`(?<dice>${DIE}(?: ?(?:\\+|and|und|,) ?${DIE})+)`),
  whole(
    `(?:roll|throw|würfle|würfel)(?: (?:${ARTICLE}))? (?<dice>${DIE}(?: ?(?:\\+|and|und|,) ?${DIE})*)(?: (?:dice|die|würfel))?`,
  ),
  whole(
    `(?<dice>${DIE}) (?:dice|die|roll|dice roll|dice roller|roller|würfel|würfeln)`,
  ),
];
const COUNTED_DICE = whole(
  "(?:(?:roll|throw) (?<count>two|three|four|five|six|\\d{1,2}) dice|(?:mit )?(?<zahl>zwei|drei|vier|fünf|sechs|\\d{1,2}) würfeln?(?: (?:werfen|würfeln))?)",
);
const PLAIN_DICE = whole(
  [
    `(?:roll|throw)(?:ing)?(?: (?:${ARTICLE}))? (?:dice|die|dices)`,
    "(?:dice|die) ?(?:roll|roller|rolling|thrower)(?: simulator)?",
    "würfeln|würfel (?:werfen|rollen|wurf)|einen würfel werfen|würfelwurf",
  ].join("|"),
);
const COUNTS: Record<string, number> = {
  two: 2,
  zwei: 2,
  three: 3,
  drei: 3,
  four: 4,
  vier: 4,
  five: 5,
  fünf: 5,
  six: 6,
  sechs: 6,
};

const LIMITS =
  "(?:(?:from|between|von|zwischen|in range|range) )?(?<from>-?\\d{1,9})(?: ?(?:to|and|bis|und|-|–|,) ?| )(?<to>-?\\d{1,9})";
const RANDOM = [
  whole(
    `(?:(?:pick|choose|generate|give me|get) )?(?:(?:${ARTICLE}) )?random (?:number|integer)s?(?: (?:generator|picker))?(?: (?:${LIMITS}|(?:up to )?(?<max>\\d{1,9})))?`,
  ),
  whole(`random ${LIMITS}`),
  whole(`(?:pick|choose|think of) a number ${LIMITS}`),
  whole(`(?:number|rng) (?:generator|picker|randomizer)(?: ${LIMITS})?`),
  whole(
    `(?:${LIMITS} )?(?:zufallszahl(?:en)?[ -]?(?:generator|generieren|erzeugen)?|zufallsgenerator|zufällige zahl)(?: (?:${LIMITS.replaceAll("?<", "?<other")}|(?:bis )?(?<max>\\d{1,9})))?`,
  ),
  whole(`wähle eine zahl ${LIMITS}`),
];

const COLOR_NAME =
  "colou?r|farbe|(?:hex|rgb|colou?r|farb)[ -]?code|hex colou?r|hex";
const FORMAT = "hex|rgb|hsl|hsv|cmyk";
const COLOR = whole(
  [
    "(?:(?:hex|rgb|html|css) )?(?:colou?r|farb)[ -]?(?:picker|chooser|selector|wähler|auswahl|picker tool)",
    `(?:${FORMAT}) (?:to|in|zu|nach) (?:${FORMAT})(?: (?:converter|colou?r|umrechner|umrechnen))?`,
  ].join("|"),
);
const COLOR_VALUE = whole(
  `(?<before>(?:${COLOR_NAME}) )?(?<value>#?[\\da-f]{6}|#?[\\da-f]{3}|(?:rgb|hsl|hsv|cmyk)a?[ :]?[(\\d][\\d\\s.,%°()/]+)(?<after> (?:${COLOR_NAME})| (?:to|in|zu|nach) (?:${FORMAT}))?`,
);

const WHEEL = whole(
  [
    `spin(?:ning)?(?: (?:${ARTICLE}))? wheel(?: spinner)?`,
    "(?:wheel )?spinner(?: wheel)?|wheel spin",
    "(?:random|picker|name|decision|prize)(?: name)? wheel",
    "wheel of names|random name picker|wheel (?:generator|picker)",
    "glücksrad (?:drehen|online|erstellen)|(?:zufalls|entscheidungs)rad",
  ].join("|"),
);
const YES_OR_NO = whole("yes (?:or|and|/) no (?:wheel|spinner)|yes no wheel");

const DREIDEL = whole(
  `(?:(?:spin|play|roll|drehe?|spiele?)(?:ing)? )?(?:(?:${ARTICLE}) )?dreidel(?: (?:spinner|spin|spinning|game|simulator|drehen|spielen|spiel))?`,
);

const METRONOME = [
  whole("metronome?(?: (?:(?:at|mit|auf) )?(?<bpm>\\d{2,3})(?: ?bpm)?)?"),
  whole("(?<bpm>\\d{2,3}) ?bpm metronome?"),
];

const INSTRUMENT_NAMES: Record<string, Instrument> = {
  bass: "bass",
  bassgitarre: "bass",
  ukulele: "ukulele",
  uke: "ukulele",
  geige: "violin",
  geigen: "violin",
  violin: "violin",
  violine: "violin",
  violinen: "violin",
};
const INSTRUMENT = `(?<name>guitar|acoustic guitar|electric guitar|gitarren?|${Object.keys(INSTRUMENT_NAMES).join("|")})`;
const TUNERS = [
  whole(`(?:chromatic |${INSTRUMENT}[ -]?)(?:tuner|stimmgerät)`),
  // On its own, a tuner can also be for cars or for radios.
  (query: string) =>
    /^(?:google tuner|(?:online )(?:tuner|stimmgerät)|(?:tuner|stimmgerät) online|stimmgerät)$/iu.test(
      query,
    )
      ? NOTHING
      : undefined,
  whole(`(?:tune (?:a |my )?${INSTRUMENT}|gitarre stimmen)`),
];

const BREATHING = whole(
  [
    "(?:(?:1|one|2|two|3|three|5|five)[ -]minute )?(?:deep |guided |calming )?breathing exercises?",
    "atemübung(?:en)?|atem ?übung (?:1|eine) minute",
    "(?<box>(?:box|square) breathing|(?:box|quadrat)[ -]?atmung)(?: (?:exercise|technique|timer|übung))?",
    "(?<sleep>4[- ]?7[- ]?8[- ](?:breathing|atmung|atemübung|atemtechnik))(?: (?:exercise|technique|method|timer))?",
  ].join("|"),
);

const ELEMENTS = whole(
  [
    `(?:(?:${ARTICLE}) )?(?:interactive )?periodic table(?: of (?:the )?(?:chemical )?elements)?`,
    `(?:(?:${ARTICLE}) )?(?:table|list) of (?:the )?(?:chemical )?elements`,
    "chemical elements|elements (?:table|chart)",
    `(?:(?:das|${ARTICLE}) )?(?:interaktives )?(?:periodensystem|periodentafel|periodentabelle)(?: der (?:chemischen )?elemente)?`,
    "chemische elemente|liste der chemischen elemente",
  ].join("|"),
);

const PLAY = "(?:play(?:ing)?|spiel(?:e|en)?) ";
/** Some names only mean the game if it says so, or that somebody wants to play. */
function game(name: string, isClear: boolean) {
  const ending = `(?: (?:${AROUND}))* ?(?:game|spiel|spielen)`;
  return whole(
    `(?:(?:${ARTICLE}) )?(?:${PLAY}(?:(?:${ARTICLE}) )?(?:${name})(?:${ending})?|(?:${name})${isClear ? `(?:${ending})?` : ending})(?: (?:against|vs|gegen)(?: (?:the|den))? computer)?`,
  );
}
const GAMES = [
  ["ticTacToe", game("tic[ -]?tac[ -]?toe|noughts and crosses", true)],
  // On its own, it is rather the animal.
  ["snake", game("snake", false)],
  ["snake", game("google snake", true)],
  ["minesweeper", game("mine ?sweeper", true)],
  ["memory", game("memory|memo|memory matching|matching pairs", false)],
  [
    "solitaire",
    game("(?:classic |klondike )?(?:solitaire|solitär|solitaer)", true),
  ],
  ["solitaire", game("klondike|patience|patiencen", false)],
  ["blockBreaker", game("(?:block|brick)s? ?breaker|atari breakout", true)],
  ["blockBreaker", game("breakout", false)],
  // On its own, somebody may want to renew their bathroom.
  ["colorTiles", game("colou?r tiles", false)],
  ["colorTiles", game("google colou?r tiles|farbkacheln", true)],
] as const;

function findGame(query: string): Tool | undefined {
  const found = GAMES.find(([, match]) => match(query));
  return found && { id: found[0] };
}

function findTuner(query: string): Tool | undefined {
  for (const match of TUNERS) {
    const found = match(query);
    if (!found) continue;
    const instrument = INSTRUMENT_NAMES[found.name?.toLowerCase() ?? ""];
    return instrument ? { id: "tuner", instrument } : { id: "tuner" };
  }
}

function findMetronome(query: string): Tool | undefined {
  for (const match of METRONOME) {
    const found = match(query);
    if (found)
      return found.bpm
        ? { id: "metronome", bpm: Number(found.bpm) }
        : { id: "metronome" };
  }
}

function findBreathing(query: string): Tool | undefined {
  const found = BREATHING(query);
  if (!found) return;
  const pattern = found.box ? "box" : found.sleep ? "sleep" : undefined;
  return pattern ? { id: "breathing", pattern } : { id: "breathing" };
}

function findTimer(query: string): Tool | undefined {
  for (const match of TIMERS) {
    const { minutes, time } = match(query) ?? NOTHING;
    const seconds = time ? parseDuration(time) : Number(minutes) * 60;
    if (seconds) return { id: "timer", seconds };
  }
  return PLAIN_TIMER(query) && { id: "timer" };
}

function findDice(query: string): Tool | undefined {
  for (const match of DICE) {
    const { dice: text } = match(query) ?? NOTHING;
    const dice = text && parseDice(text);
    if (dice) return { id: "dice", dice };
  }
  const { count, zahl } = COUNTED_DICE(query) ?? NOTHING;
  const number = count ?? zahl;
  const dice =
    number && parseDice(`${COUNTS[number.toLowerCase()] ?? number}d6`);
  if (dice) return { id: "dice", dice };
  return PLAIN_DICE(query) && { id: "dice" };
}

function findRandom(query: string): Tool | undefined {
  for (const match of RANDOM) {
    const found = match(query);
    if (!found) continue;
    const limits = [
      found.from ?? found.otherfrom ?? 1,
      found.to ?? found.otherto ?? found.max ?? 100,
    ].map(Number);
    return {
      id: "random",
      from: Math.min(...limits),
      to: Math.max(...limits),
    };
  }
}

/** Whether it is not rather a number, a word such as "facade" or a hashtag. */
function isClearColor(value: string, around: string) {
  // It names its own format: "rgb(255, 136, 0)".
  if (/^(?:rgb|hsl|hsv|cmyk)/iu.test(value)) return true;
  if (value.startsWith("#"))
    return Boolean(around) || value.length === 7 || /[a-f]/iu.test(value);
  if (/^\d{3}$/u.test(value)) return /hex/iu.test(around);
  return Boolean(around) && /\d|^(.)\1+$/u.test(value);
}

function findColor(query: string): Tool | undefined {
  if (COLOR(query)) return { id: "color" };
  const { after = "", before = "", value } = COLOR_VALUE(query) ?? NOTHING;
  if (!value || !isClearColor(value, before + after)) return;
  const color = parseColor(value);
  return color && { id: "color", color };
}

function findWheel(query: string): Tool | undefined {
  if (YES_OR_NO(query)) return { id: "wheel", isYesOrNo: true };
  return WHEEL(query) && { id: "wheel" };
}

const CALCULATOR = whole(
  "(?:scientific |simple |wissenschaftlicher )?(?:calculator|calc|taschenrechner)|rechner",
);

function findCalculator(query: string, locale?: string): Tool | undefined {
  const calculation = findCalculation(query, locale);
  if (calculation) return { id: "calculator", calculation };
  return CALCULATOR(query) && { id: "calculator" };
}

function findConverter(query: string, locale?: string): Tool | undefined {
  const conversion = findConversion(query, locale);
  return conversion && { id: "converter", ...conversion };
}

/**
 * The tool that a search asks for, in English or German. The language only
 * tells how numbers are written.
 */
export function findTool(search: string, locale?: string): Tool | undefined {
  const query = search
    // Small digits would become normal ones, and "1½" would be "11/2".
    .replaceAll("²", "^2")
    .replaceAll("³", "^3")
    .replace(/(?<=\d)(?=[½¼¾⅓⅔⅛])/gu, " ")
    .normalize("NFKC")
    .replaceAll("\u2044", "/")
    .trim()
    .replace(/\s+/gu, " ")
    // "5!" is a calculation.
    .replace(/ ?(?:\?|(?<!\d|\))!|\.)+$/u, "");
  if (query.length > 60) return;

  return (
    findTimer(query) ??
    (STOPWATCH(query) && { id: "stopwatch" }) ??
    (COIN(query) && { id: "coin" }) ??
    findDice(query) ??
    findRandom(query) ??
    findColor(query) ??
    findWheel(query) ??
    (DREIDEL(query) && { id: "dreidel" }) ??
    findMetronome(query) ??
    findTuner(query) ??
    findBreathing(query) ??
    (ELEMENTS(query) && { id: "elements" }) ??
    findGame(query) ??
    findConverter(query, locale) ??
    findCalculator(query, locale)
  );
}
