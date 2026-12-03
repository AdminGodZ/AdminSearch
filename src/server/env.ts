const DEFAULT_SEARXNG_URL = "http://127.0.0.1:8080";

/**
 * Reads an integer environment variable, falling back when it is missing,
 * malformed or outside the accepted range.
 */
export function readIntegerEnv(
  name: string,
  fallback: number,
  { min = 1, max = Number.MAX_SAFE_INTEGER } = {},
) {
  const raw = process.env[name]?.trim();

  if (!raw) {
    return fallback;
  }

  const parsed = Number(raw);

  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
}

export function getSearxngBaseUrl() {
  return (process.env.SEARXNG_INTERNAL_URL || DEFAULT_SEARXNG_URL).replace(
    /\/+$/u,
    "",
  );
}
