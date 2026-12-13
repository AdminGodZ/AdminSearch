// URL normalization for deduplicating results across engines. The key is
// only used for comparison; the displayed URL stays what the engine gave.

const TRACKING_PARAMS = new Set([
  "_ga",
  "_gl",
  "_hsenc",
  "_hsmi",
  "dclid",
  "fbclid",
  "gbraid",
  "gclid",
  "gclsrc",
  "igshid",
  "mc_cid",
  "mc_eid",
  "mkt_tok",
  "msclkid",
  "oly_anon_id",
  "oly_enc_id",
  "ref_src",
  "ref_url",
  "rut",
  "s_kwcid",
  "srsltid",
  "trk",
  "twclid",
  "vero_conv",
  "vero_id",
  "wbraid",
  "yclid",
]);

const AMP_QUERY_PARAMS = new Set(["amp", "amp_js_v", "amp_gsa", "usqp"]);

function isTrackingParam(name: string) {
  const lower = name.toLowerCase();
  return (
    TRACKING_PARAMS.has(lower) ||
    lower.startsWith("utm_") ||
    lower.startsWith("pk_") ||
    AMP_QUERY_PARAMS.has(lower)
  );
}

/** Strip only known tracking fields from a navigable web link when requested. */
export function cleanResultUrl(url: URL): string {
  for (const name of new Set(url.searchParams.keys())) {
    if (isTrackingParam(name) && !AMP_QUERY_PARAMS.has(name.toLowerCase())) {
      url.searchParams.delete(name);
    }
  }
  return url.href;
}

/** Unwraps Google AMP cache URLs such as example-com.cdn.ampproject.org/c/s/example.com/a. */
function unwrapAmpCache(url: URL): URL {
  if (!url.hostname.endsWith(".cdn.ampproject.org")) {
    return url;
  }

  const match = /^\/[a-z]\/(s\/)?(.+)$/u.exec(url.pathname);

  if (!match?.[2]) {
    return url;
  }

  try {
    return new URL(`${match[1] ? "https" : "http"}://${match[2]}${url.search}`);
  } catch {
    return url;
  }
}

function stripAmpPath(pathname: string) {
  return pathname
    .replace(/\/amp\/?$/iu, "/")
    .replace(/^\/amp\//iu, "/")
    .replace(/\.amp(\.html?)?$/iu, "$1");
}

/**
 * Returns a comparison key: scheme-less, lowercase host without `www.`/`m.`/
 * `amp.`, default ports and fragments removed, tracking and AMP parameters
 * removed, remaining parameters sorted, trailing slash removed.
 * Returns undefined for anything that is not an http(s) URL.
 */
export function normalizeUrlKey(input: string): string | undefined {
  let url: URL;

  try {
    url = unwrapAmpCache(new URL(input));
  } catch {
    return undefined;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return undefined;
  }

  const host = url.hostname
    .toLowerCase()
    .replace(/\.$/u, "")
    .replace(/^(www\d?|m|amp)\./u, "");
  // URL already strips the default port for the input scheme.
  const port = url.port ? `:${url.port}` : "";

  const params = [...url.searchParams.entries()]
    .filter(([name]) => !isTrackingParam(name))
    .sort(([a, av], [b, bv]) =>
      a === b ? av.localeCompare(bv) : a < b ? -1 : 1,
    );
  const search = params.length
    ? `?${new URLSearchParams(params).toString()}`
    : "";

  let pathname = stripAmpPath(url.pathname);

  try {
    pathname = decodeURI(pathname);
  } catch {
    // Keep the encoded form when it is not valid percent-encoding.
  }

  pathname = pathname.replace(/\/+$/u, "");

  return `${host}${port}${pathname}${search}`;
}
