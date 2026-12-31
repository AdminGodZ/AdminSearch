const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  ein: 1,
  eine: 1,
  einer: 1,
  half: 0.5,
  "half a": 0.5,
  "half an": 0.5,
  halbe: 0.5,
  "eine halbe": 0.5,
  "einer halben": 0.5,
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
  seven: 7,
  sieben: 7,
  eight: 8,
  acht: 8,
  nine: 9,
  neun: 9,
  ten: 10,
  zehn: 10,
  twelve: 12,
  zwölf: 12,
  fifteen: 15,
  fünfzehn: 15,
  twenty: 20,
  zwanzig: 20,
  thirty: 30,
  dreissig: 30,
  dreißig: 30,
  "forty five": 45,
  "forty-five": 45,
  fünfundvierzig: 45,
  sixty: 60,
  sechzig: 60,
};
const UNITS = [
  { seconds: 3600, pattern: "h|hrs?|hours?|std\\.?|stunden?" },
  { seconds: 60, pattern: "m|mins?|minutes?|minuten?" },
  { seconds: 1, pattern: "s|secs?|seconds?|sek\\.?|sekunden?" },
];

const NUMBER = `\\d+(?:[.,]\\d+)?|${Object.keys(NUMBER_WORDS)
  // The longest first: "half an" must not end after "half".
  .toSorted((one, other) => other.length - one.length)
  .join("|")}`;
const UNIT = UNITS.map(({ pattern }) => pattern).join("|");
/** "5 minutes", "1h 30m", "eine halbe Stunde", for use in other patterns. */
const PART = `(?:${NUMBER})[\\s-]?(?:${UNIT})(?!\\p{L})`;
const AMOUNTS = `${PART}(?:(?:,? | and | und )?${PART}){0,2}`;
export const DURATION = `(?:${AMOUNTS}|\\d{1,3}(?::\\d{2}){1,2})`;

const PARTS = new RegExp(`(${NUMBER})[\\s-]?(${UNIT})(?!\\p{L})`, "giu");

/** The longest time that hours, minutes and seconds with two digits show. */
export const MAX_SECONDS = 99 * 3600 + 59 * 60 + 59;

/** Reads what `DURATION` matches. */
export function parseDuration(text: string) {
  let seconds = 0;
  if (text.includes(":"))
    seconds = text
      .split(":")
      .reduce((total, part) => total * 60 + Number(part), 0);
  else
    for (const [, amount, unit] of text.matchAll(PARTS)) {
      const number =
        NUMBER_WORDS[amount.toLowerCase()] ?? Number(amount.replace(",", "."));
      const { seconds: length = 0 } =
        UNITS.find(({ pattern }) =>
          new RegExp(`^(?:${pattern})$`, "iu").test(unit),
        ) ?? {};
      seconds += number * length;
    }
  seconds = Math.round(seconds);
  return seconds > 0 && seconds <= MAX_SECONDS ? seconds : undefined;
}

/** "4:05" or "1:04:05". */
export function formatDuration(seconds: number) {
  const parts = [Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  const hours = Math.floor(seconds / 3600);
  const [first, ...others] = hours ? [hours, ...parts] : parts;
  return [first, ...others.map((part) => String(part).padStart(2, "0"))].join(
    ":",
  );
}

/** Digits fill the time from the right, as on a microwave: "130" is 1:30. */
export function readDigits(text: string) {
  const digits = text.replace(/\D/gu, "").replace(/^0+/u, "").slice(-6);
  const [hours, minutes, seconds] = (
    digits.padStart(6, "0").match(/../gu) ?? []
  ).map(Number);
  return {
    seconds: Math.min(hours * 3600 + minutes * 60 + seconds, MAX_SECONDS),
    /** What was typed, not yet carried over: "0:90". */
    text:
      digits.length > 4
        ? `${digits.slice(0, -4)}:${digits.slice(-4, -2)}:${digits.slice(-2)}`
        : `${digits.slice(0, -2) || "0"}:${digits.slice(-2).padStart(2, "0")}`,
  };
}
