import { getLocale, getTranslations } from "next-intl/server";

import {
  type HiddenResult,
  openHiddenResult,
  readOpenParam,
} from "@/features/search/server/open-link";
import { getEnabledEnginesForTab } from "@/features/settings/lib/preferences";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import { getClientIpFromHeaders } from "@/server/client-ip";
import { getSearchEngines } from "@/server/engines";
import { cleanResultUrl } from "@/server/engines/url";
import { checkRateLimit, createRateLimitHeaders } from "@/server/rate-limit";
import { createClientClosedResponse } from "@/server/upstream-fetch";

/**
 * Finds a page by its title within one site. Bing ignores "site:", and the
 * others soon answer such searches with a CAPTCHA, which would then keep
 * them out of normal searches as well.
 */
const LOOKUP_ENGINE = "brave";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/gu, (character) => escapes[character] ?? "");
}

/** A small page for the visitor who has to wait or cannot be sent on. */
async function createNotice(
  status: number,
  reason: "waiting" | "failed" | "expired" | "busy",
  {
    result,
    retrySeconds,
    headers,
  }: {
    result?: HiddenResult;
    retrySeconds?: number;
    headers?: Record<string, string>;
  } = {},
) {
  const [t, locale] = await Promise.all([getTranslations("Open"), getLocale()]);
  const site = result ? new URL(result.url) : undefined;
  const lines = [
    `<h1>${escapeHtml(t(`${reason}Title`))}</h1>`,
    `<p>${escapeHtml(t(`${reason}Description`, { seconds: retrySeconds ?? 0 }))}</p>`,
    result ? `<p class="result">${escapeHtml(result.title)}</p>` : "",
    site
      ? `<p><a href="${escapeHtml(site.origin)}" rel="noreferrer">${escapeHtml(t("goToSite", { site: site.hostname.replace(/^www\./u, "") }))}</a></p>`
      : "",
  ];

  return new Response(
    `<!doctype html>
<html lang="${escapeHtml(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${retrySeconds ? `<meta http-equiv="refresh" content="${retrySeconds}">` : ""}
<title>AdminSearch</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; min-height: 100vh; display: grid; place-content: center; font: 16px/1.6 system-ui, sans-serif; background: light-dark(#fff, #0f161c); color: light-dark(#14212c, #e6ecf0); }
main { max-width: 32rem; padding: 2rem; }
h1 { font-size: 1.4rem; font-weight: 500; margin: 0 0 .5rem; }
p { margin: 0 0 1rem; }
a { color: light-dark(#165a8c, #8cc0e6); }
.result { color: light-dark(#556471, #97a6b2); }
</style>
</head>
<body><main>${lines.join("\n")}</main></body>
</html>`,
    {
      status,
      headers: {
        ...headers,
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
      },
    },
  );
}

/** Opens a result whose address had to stay unknown until now. */
export async function GET(request: Request) {
  const result = readOpenParam(new URL(request.url).searchParams.get("r"));

  if (!result) return createNotice(400, "expired");

  const rateLimit = await checkRateLimit(
    `open:${getClientIpFromHeaders(request.headers)}`,
  );

  if (!rateLimit.allowed) {
    return createNotice(429, "busy", {
      result,
      headers: createRateLimitHeaders(rateLimit),
    });
  }

  const { settings, engines } = await getPersistedPreferences();
  const canLookUp = getEnabledEnginesForTab(engines, "all").includes(
    LOOKUP_ENGINE,
  );

  try {
    const opened = await openHiddenResult(result, {
      signal: request.signal,
      searchSite: canLookUp
        ? async (query) => {
            const found = await getSearchEngines("all").search(
              { query, page: 1, safeSearch: 0 },
              {
                engines: [LOOKUP_ENGINE],
                signal: request.signal,
                settle: true,
              },
            );
            return found.results;
          }
        : undefined,
    });

    if (opened && "url" in opened) {
      return new Response(null, {
        status: 302,
        headers: {
          location: settings.trackerCleaner
            ? cleanResultUrl(new URL(opened.url))
            : opened.url,
          "referrer-policy": "no-referrer",
          "cache-control": "private, max-age=3600",
        },
      });
    }

    return opened
      ? createNotice(200, "waiting", {
          result,
          retrySeconds: Math.ceil(opened.waitMs / 1000) + 1,
        })
      : createNotice(502, "failed", { result });
  } catch (error) {
    if (request.signal.aborted) return createClientClosedResponse();
    throw error;
  }
}
