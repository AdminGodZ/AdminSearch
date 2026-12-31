import type { RequestHeaders } from "@/server/client-ip";
import { splitLanguage } from "@/server/engines/query";

/** The country of the visitor's address, from the networks that tell it. */
const COUNTRY_HEADERS = ["cf-ipcountry", "x-vercel-ip-country"];
/** What English browsers prefer in every country. */
const ENGLISH_ANYWHERE = /^en-us$/iu;

/** The first language of a header such as "de-CH,de;q=0.9,en;q=0.8". */
function readPreferredLanguage(headers: RequestHeaders) {
  return /^\s*([a-z]{2,3}(?:-[a-z0-9]{2,8})*)\s*(?:[,;]|$)/iu.exec(
    headers.get("accept-language") ?? "",
  )?.[1];
}

function readCountry(headers: RequestHeaders) {
  return COUNTRY_HEADERS.map((name) => headers.get(name)?.trim()).find(
    // "XX" is unknown, "T1" is Tor.
    (country) => /^(?!xx)[a-z]{2}$/iu.test(country ?? ""),
  );
}

/**
 * The language and country to ask for. What the visitor chose in the settings
 * ("de-CH", "de" or "auto") comes first, then where they are, then what their
 * browser prefers. Without a country, the one the server is in counts.
 */
export function resolveVisitor(locale: string, headers: RequestHeaders) {
  const chosen = locale === "auto" ? undefined : locale;
  const preferred = readPreferredLanguage(headers);
  const country =
    splitLanguage(chosen).country ??
    readCountry(headers) ??
    (ENGLISH_ANYWHERE.test(preferred ?? "")
      ? undefined
      : splitLanguage(preferred).country);

  return { country: country?.toLowerCase(), language: chosen ?? preferred };
}

/** The address of this app as the visitor sees it, also behind a proxy. */
export function resolveOrigin(headers: RequestHeaders) {
  const first = (name: string) => headers.get(name)?.split(",")[0].trim();
  const host = first("x-forwarded-host") || first("host");
  const protocol = first("x-forwarded-proto") === "https" ? "https" : "http";

  return host && /^(?:[\w.-]+|\[[\da-f:.]+\])(?::\d+)?$/iu.test(host)
    ? `${protocol}://${host}`
    : undefined;
}
