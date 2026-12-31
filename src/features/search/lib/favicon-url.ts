const EXTENSION = ".ico";

/**
 * The address says all that an icon depends on, and it ends like that of a
 * file: this is what makes a CDN such as Cloudflare keep a copy near the
 * visitor.
 */
export function getFaviconUrl(hostname: string, resolver: string) {
  return `/api/favicon/${resolver}/${encodeURIComponent(hostname + EXTENSION)}`;
}

/** The site in the last part of such an address. */
export function parseFaviconFile(file: string) {
  return file.endsWith(EXTENSION) ? file.slice(0, -EXTENSION.length) : null;
}
