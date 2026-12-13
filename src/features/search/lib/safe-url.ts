const SAFE_WEB_PROTOCOLS = new Set(["http:", "https:"]);

export function normalizeWebUrl(value: string | undefined) {
  if (!value) {
    return undefined;
  }

  try {
    const url = new URL(value);

    if (!SAFE_WEB_PROTOCOLS.has(url.protocol)) {
      return undefined;
    }

    return url.toString();
  } catch {
    return undefined;
  }
}

/** Pagination and rendering must agree on which results have a usable link. */
export function getResultUrl(result: Record<string, unknown>) {
  for (const key of ["url", "img_src", "thumbnail_src"]) {
    const value = result[key];
    if (typeof value === "string" && value.trim()) {
      return normalizeWebUrl(value);
    }
  }
  return undefined;
}
