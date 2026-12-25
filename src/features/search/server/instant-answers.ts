import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { SettingsState } from "@/features/settings/lib/preferences";
import { readLimitedBody } from "../../../server/response-body.ts";
import {
  formatCalculatedNumber,
  isNumberLookup,
  looksLikeCalculatorExpression,
} from "../lib/calculator-query.ts";
import { HASH_COMMAND } from "../lib/private-queries.ts";

type AnswerContext = {
  settings: SettingsState;
  clientIp?: string;
  userAgent?: string;
  now?: Date;
};

const stats = {
  min: (v: number[]) => Math.min(...v),
  max: (v: number[]) => Math.max(...v),
  sum: (v: number[]) => v.reduce((a, b) => a + b, 0),
  product: (v: number[]) => v.reduce((a, b) => a * b, 1),
  avg: (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length,
  range: (v: number[]) => Math.max(...v) - Math.min(...v),
};

// In German a comma starts the decimals and dots only group digits: "1.000" is
// a thousand. The dot of "1.5" cannot group, so it still starts the decimals.
const GERMAN_GROUPS = /(?<![\d.,])[1-9]\d{0,2}(?:\.\d{3})+(?![\d.])/gu;

function dropGermanGroups(query: string) {
  return query.replace(GERMAN_GROUPS, (number) =>
    isIP(number) ? number : number.replaceAll(".", ""),
  );
}

/** Rewrites German notation, "pow(1,5; 2)", to the calculator's own. */
function readGermanNumbers(query: string) {
  return dropGermanGroups(query)
    .replace(/(?<=\d),(?=\d)/gu, ".")
    .replaceAll(";", ",");
}

function writeGermanNumbers(answer: string) {
  return answer.replaceAll(", ", "; ").replace(/(?<=\d)\.(?=\d)/gu, ",");
}

/**
 * Commas separate the numbers when nothing else does. Next to spaces they can
 * also be decimal or thousands marks: only German decimals are clear then.
 */
function parseNumberList(list: string, de: boolean) {
  const tokens = list
    .split(/\s*,\s+|\s+,?/u)
    .map((token) => token.replace(/^,+|,+$/gu, ""))
    .filter(Boolean);
  let numbers = tokens;

  if (tokens.some((token) => token.includes(","))) {
    if (de && tokens.every((token) => /^[-+]?\d+(?:,\d+)?$/u.test(token)))
      numbers = tokens.map((token) => token.replace(",", "."));
    else if (tokens.length === 1 && !(de && list.includes(".")))
      numbers = tokens[0].split(/,+/u);
    else return [];
  }

  // The "000" in "1,000,000" shows that the commas group digits.
  return numbers.some((number) => /^[-+]?0\d/u.test(number))
    ? []
    : numbers.map(Number);
}

function statistics(query: string, de: boolean) {
  const match =
    /^(min|max|sum|product|avg|average|range)\s+([-+.\d,\s]+)$/i.exec(query);
  if (!match) return;
  const name = match[1].toLowerCase();
  const values = parseNumberList(
    de ? dropGermanGroups(match[2]) : match[2],
    de,
  );
  if (values.length < 2 || !values.every(Number.isFinite)) return;
  const key = name === "average" ? "avg" : name;
  const result = formatCalculatedNumber(
    stats[key as keyof typeof stats](values),
  );
  return result && `${name} = ${result}`;
}

function randomAnswer(query: string) {
  const match =
    /^random\s+(uuid|color|hash|string|number)(?:\s+(\d{1,9})(?:\s+(\d{1,9}))?)?$/i.exec(
      query,
    );
  if (!match) return;
  const kind = match[1].toLowerCase();
  if (kind === "number") {
    const max = Number(match[3] ?? match[2] ?? 100);
    const min = Number(match[3] ? match[2] : 1);
    if (min <= max) return String(randomInt(min, max + 1));
    return;
  }
  if (match[3] || (match[2] && kind !== "string")) return;
  if (kind === "uuid") return randomUUID();
  if (kind === "color") return `#${randomBytes(3).toString("hex")}`;
  if (kind === "hash") return randomBytes(32).toString("hex");
  const length = Number(match[2] ?? 16);
  if (length > 0 && length <= 128)
    return randomBytes(length).toString("base64url").slice(0, length);
}

let torList: Promise<Set<string>> | undefined;
let expiresAt = 0;
async function torStatus(address: string | undefined, de: boolean) {
  const unknown = de ? "Tor-Status nicht verfügbar" : "Tor status unavailable";
  if (!address || !isIP(address)) return unknown;
  try {
    // Match locally against a public list. The lookup never sends the user's IP.
    if (!torList || Date.now() > expiresAt) {
      expiresAt = Date.now() + 15 * 60_000;
      torList = fetch("https://check.torproject.org/torbulkexitlist", {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(2000),
      }).then(async (response) => {
        if (!response.ok) throw new Error("Exit list unavailable");
        const body = await readLimitedBody(response.body, 512 * 1024);
        const addresses = new Set(
          body
            .toString("utf8")
            .split(/\s+/u)
            .filter((value) => isIP(value)),
        );
        if (!addresses.size) throw new Error("Empty exit list");
        return addresses;
      });
    }
    return (await torList).has(address)
      ? de
        ? "Die IP-Adresse steht auf der Tor-Exit-Liste."
        : "Your IP is on the Tor exit list."
      : de
        ? "Die IP-Adresse steht nicht auf der Tor-Exit-Liste."
        : "Your IP is absent from the Tor exit list.";
  } catch {
    expiresAt = Date.now() + 60_000;
    return unknown;
  }
}

// Current names of zones that Intl still lists under their former ones.
const RENAMED_ZONES = [
  "Africa/Asmara",
  "America/Nuuk",
  "Asia/Ho_Chi_Minh",
  "Asia/Kathmandu",
  "Asia/Kolkata",
  "Asia/Yangon",
  "Atlantic/Faroe",
  "Europe/Kyiv",
  "Pacific/Chuuk",
  "Pacific/Kanton",
  "Pacific/Pohnpei",
];

// Zone cities that usually mean another place or no place at all: San Juan is
// in Puerto Rico, Norfolk and Petersburg in Virginia. They need the full name.
const AMBIGUOUS_CITIES = new Set([
  "casey",
  "center",
  "christmas",
  "cordoba",
  "davis",
  "easter",
  "knox",
  "la_rioja",
  "marengo",
  "midway",
  "monticello",
  "norfolk",
  "palmer",
  "petersburg",
  "san_juan",
  "vincennes",
  "wake",
]);

let zoneNames: string[] | undefined;
function timeInZone(query: string, locale: string, now: Date) {
  const city = /^(?:time(?: in)?|uhrzeit(?: in)?)\s+([\p{L} _/-]{2,70})$/iu
    // Zone names are plain ASCII: "Zürich" is Europe/Zurich.
    .exec(query.normalize("NFD").replace(/\p{M}/gu, ""))?.[1];
  if (!city) return;
  const name = city.toLowerCase().replaceAll(" ", "_");
  if (AMBIGUOUS_CITIES.has(name)) return;
  zoneNames ??= [
    "UTC",
    ...RENAMED_ZONES,
    ...Intl.supportedValuesOf("timeZone"),
  ];
  const zone = zoneNames.find(
    (z) => z.toLowerCase() === name || z.toLowerCase().endsWith(`/${name}`),
  );
  if (!zone) return;
  const formatted = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    timeStyle: "medium",
    dateStyle: "medium",
  }).format(now);
  return `${zone.replaceAll("_", " ")} · ${formatted}`;
}

async function convertUnits(query: string) {
  const match =
    /^(-?(?:\d+\.?\d*|\.\d+))\s*([a-z°]{1,18})\s+(?:to|in|as)\s+([a-z°]{1,18})$/iu.exec(
      query,
    );
  if (!match || !Number.isFinite(Number(match[1]))) return;
  const [, amount, from, to] = match;
  const unitName = (input: string) =>
    input.replace(/^°([cf])$/iu, (_, s: string) => `deg${s.toUpperCase()}`);
  try {
    const { unit } = await import("mathjs");
    const answer = unit(Number(amount), unitName(from)).toNumber(unitName(to));
    if (Number.isFinite(answer))
      return `${amount} ${from} = ${Number(answer.toPrecision(12))} ${to}`;
  } catch {
    // Unrecognized units are ordinary searches.
  }
}

/** Only unambiguous answer commands short-circuit outbound searches. */
export async function instantAnswer(
  query: string,
  { settings, clientIp, userAgent, now }: AnswerContext,
): Promise<string | undefined> {
  const de = settings.uiLanguage === "de";
  if (settings.selfInfo) {
    if (/^(ip|my ip)$/iu.test(query))
      return (
        clientIp ??
        (de ? "IP-Adresse nicht verfügbar" : "IP address unavailable")
      );
    if (/^user[- ]agent$/iu.test(query))
      return (
        userAgent ??
        (de ? "User-Agent nicht verfügbar" : "User agent unavailable")
      );
  }
  if (settings.torCheck && /^(?:tor|tor check|check tor)$/iu.test(query))
    return torStatus(clientIp, de);
  const hash = HASH_COMMAND.exec(query);
  if (hash) {
    if (!settings.hashSearch)
      return de
        ? "Hash-Berechnung ist deaktiviert."
        : "Hash calculation is disabled.";
    // The pattern also accepts "ſha256"; NFKC turns that into "sha256".
    const algorithm = hash[1].normalize("NFKC").toLowerCase().replace("-", "");
    return createHash(algorithm).update(hash[2]).digest("hex");
  }
  const simple =
    randomAnswer(query) ??
    (settings.timeZone
      ? timeInZone(query, settings.uiLanguage, now ?? new Date())
      : undefined);
  if (simple) return simple;
  const calculated = await calculatedAnswer(query, settings, de);
  return calculated && de ? writeGermanNumbers(calculated) : calculated;
}

async function calculatedAnswer(
  query: string,
  settings: SettingsState,
  de: boolean,
) {
  const statistic = statistics(query, de);
  if (statistic) return statistic;
  const input = de ? readGermanNumbers(query) : query;
  if (settings.unitConverter) {
    const conversion = await convertUnits(input);
    if (conversion) return conversion;
  }
  // Plain numbers and single words such as "pi" remain searchable.
  if (
    settings.calculator &&
    /[+*/^%!()-]/u.test(query) &&
    !isNumberLookup(query) &&
    looksLikeCalculatorExpression(input)
  ) {
    const { calculateAnswer } = await import("../lib/calculator.ts");
    return calculateAnswer(input);
  }
}
