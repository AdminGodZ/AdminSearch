// Validation of single result fields, shared by the image, video, news and
// Bing adapters. Everything here is pure.

const MAX_URL_LENGTH = 4096;

/** Absolute http(s) URL without credentials, else undefined. */
export function webUrl(value: unknown, base?: string): URL | undefined {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) {
    return undefined;
  }

  const text = value.trim();

  if (!text) {
    return undefined;
  }

  const url = URL.parse(text.startsWith("//") ? `https:${text}` : text, base);

  if (
    !url ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password
  ) {
    return undefined;
  }

  return url;
}

/** Shortens text to `max` characters, never in the middle of an emoji. */
export function clampText(text: string, max: number): string {
  return text.length > max
    ? `${text
        .slice(0, max - 1)
        .replace(/\p{Cs}$/u, "")
        .trimEnd()}…`
    : text;
}

export function cutEnd(text: string, end: string | undefined) {
  return end && text.endsWith(end)
    ? text.slice(0, -end.length).trimEnd()
    : text;
}
