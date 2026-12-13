import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { SettingsState } from "@/features/settings/lib/preferences";
import { readLimitedBody } from "../../../server/response-body.ts";
import { looksLikeCalculatorExpression } from "../lib/calculator-query.ts";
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

function statistics(query: string) {
  const match =
    /^(min|max|sum|product|avg|average|range)\s+([-+.\d,\s]+)$/iu.exec(query);
  if (!match) return;
  const name = match[1].toLowerCase();
  const values = match[2]
    .split(/[,\s]+/u)
    .filter(Boolean)
    .map(Number);
  if (values.length < 2 || !values.every(Number.isFinite)) return;
  const key = name === "average" ? "avg" : name;
  const result = stats[key as keyof typeof stats](values);
  return Number.isFinite(result) ? `${name} = ${result}` : undefined;
}

function randomAnswer(query: string) {
  const match =
    /^random\s+(uuid|color|hash|string|number)(?:\s+(\d{1,9})(?:\s+(\d{1,9}))?)?$/iu.exec(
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

let zoneNames: string[] | undefined;
function timeInZone(query: string, locale: string, now: Date) {
  const city =
    /^(?:time(?: in)?|uhrzeit(?: in)?)\s+([\p{L} _/-]{2,70})$/iu.exec(
      query,
    )?.[1];
  if (!city) return;
  const name = city.toLowerCase().replaceAll(" ", "_");
  zoneNames ??= ["UTC", ...Intl.supportedValuesOf("timeZone")];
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
    return createHash(hash[1].toLowerCase().replace("-", ""))
      .update(hash[2])
      .digest("hex");
  }
  const simple =
    statistics(query) ??
    randomAnswer(query) ??
    (settings.timeZone
      ? timeInZone(query, settings.uiLanguage, now ?? new Date())
      : undefined);
  if (simple) return simple;
  if (settings.unitConverter) {
    const conversion = await convertUnits(query);
    if (conversion) return conversion;
  }
  // Plain numbers and single words such as "pi" remain searchable.
  if (
    settings.calculator &&
    /[+*/^%!()-]/u.test(query) &&
    // Avoid interpreting ISO dates, phone numbers, ISBNs and ranges as
    // exclusive calculator commands. Spaced subtraction is unambiguous.
    !/^\+?\d+(?:-\d+){2,}$/u.test(query) &&
    !/^\d{4}-\d{1,4}$/u.test(query) &&
    looksLikeCalculatorExpression(query)
  ) {
    const { calculateAnswer } = await import("../lib/calculator.ts");
    return calculateAnswer(query);
  }
}
