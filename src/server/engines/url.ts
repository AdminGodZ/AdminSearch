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

// Matomo's (formerly Piwik) campaign fields. Not every "pk_" name is one:
// "pk_id" is a common record ID.
const MATOMO_PARAM =
  /^pk_(?:ab[ev]|campaign|cid|content|cpn|creative|group|keyword|kwd|medium|placement|source|vid)$/u;

const AMP_QUERY_PARAMS = new Set(["amp", "amp_js_v", "amp_gsa", "usqp"]);

function isTrackingParam(name: string) {
  const lower = name.toLowerCase();
  return (
    TRACKING_PARAMS.has(lower) ||
    lower.startsWith("utm_") ||
    MATOMO_PARAM.test(lower) ||
    AMP_QUERY_PARAMS.has(lower)
  );
}

/** Decodes a query component; text that is not UTF-8 stays as it is. */
function decodeQueryPart(text: string) {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
}

/** The query's fields as written, each with its decoded name and value. */
function queryFields(url: URL) {
  return url.search
    .slice(1)
    .split("&")
    .filter(Boolean)
    .map((raw) => {
      const [name = "", ...value] = raw.split("=");
      return {
        raw,
        name: decodeQueryPart(name),
        value: decodeQueryPart(value.join("=")),
      };
    });
}

/**
 * Strip only known tracking fields from a navigable web link when requested.
 * The other fields keep their exact spelling: `searchParams` would rewrite
 * all of them, which breaks queries that are not UTF-8 form data.
 */
export function cleanResultUrl(url: URL): string {
  const fields = queryFields(url);
  const kept = fields.filter(
    ({ name }) =>
      !isTrackingParam(name) || AMP_QUERY_PARAMS.has(name.toLowerCase()),
  );

  if (kept.length < fields.length) {
    url.search = kept.map(({ raw }) => raw).join("&");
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

/** A year or number, or a name of three words: "/2026/12/a", "/a-b-c". */
const ARTICLE_PATH = /\d{4}|-[^/-]*-/u;

/**
 * Maps the path of an article's AMP copy to the article. "amp" is also an
 * ordinary word (sourcegraph.com/amp, /wiki/Amp), so without the trailing
 * slash of "/post/amp/" the rest has to look like an article.
 */
function stripAmpPath(pathname: string) {
  let path = pathname;

  if (/^\/.+\/amp\/$/u.test(path)) {
    path = path.slice(0, -"/amp/".length);
  } else if (path.endsWith("/amp") && ARTICLE_PATH.test(path)) {
    path = path.slice(0, -"/amp".length);
  }

  if (path.startsWith("/amp/") && ARTICLE_PATH.test(path)) {
    path = path.slice("/amp".length);
  }

  return path.replace(/\.amp(\.html?)?$/iu, "$1");
}

/**
 * Returns a comparison key: scheme-less, lowercase host without `www.`/`m.`/
 * `amp.`, default ports and anchors removed, tracking and AMP parameters
 * removed, remaining parameters sorted, trailing slash removed. A fragment
 * that is a client-side route ("#/guide", "#!topic/a") names its own page.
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

  const params = queryFields(url)
    .filter(({ name }) => !isTrackingParam(name))
    .map(
      ({ name, value }) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
    )
    .sort();
  const search = params.length ? `?${params.join("&")}` : "";
  const route = /^#(?:!\/?|\/)[^/]/u.test(url.hash) ? url.hash : "";

  let pathname = stripAmpPath(url.pathname);

  try {
    pathname = decodeURI(pathname);
  } catch {
    // Keep the encoded form when it is not valid percent-encoding.
  }

  pathname = pathname.replace(/(?<!\/)\/+$/u, "");

  return `${host}${port}${pathname}${search}${route}`;
}
