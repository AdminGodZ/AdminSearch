import { SiteFavicon } from "@/features/search/components/site-favicon";
import type { SearchResult } from "@/features/search/types";
import type { UrlFormattingMode } from "@/features/settings/lib/preferences";

export function getFaviconUrl(hostname: string, faviconResolver: string) {
  const params = new URLSearchParams({
    authority: hostname,
    resolver: faviconResolver,
  });

  return `/api/favicon?${params.toString()}`;
}

export type ResultMeta = {
  faviconUrl?: string;
  host: string;
  path: string;
  protocol: string;
};

export function getResultMeta(
  result: SearchResult,
  faviconResolver: string,
): ResultMeta {
  try {
    const parsed = new URL(result.url);
    const path =
      parsed.pathname === "/" && !parsed.search && !parsed.hash
        ? ""
        : `${parsed.pathname}${parsed.search}${parsed.hash}`;

    return {
      faviconUrl: getFaviconUrl(parsed.hostname, faviconResolver),
      host: parsed.hostname.replace(/^www\./u, ""),
      path,
      protocol: parsed.protocol,
    };
  } catch {
    return {
      host: result.source ?? result.displayUrl ?? result.url,
      path: "",
      protocol: "https:",
    };
  }
}

type ResultSourceProps = {
  label: string;
  meta: ResultMeta;
  showFavicon: boolean;
  url: string;
  urlFormatting: UrlFormattingMode;
};

/** Favicon, site label and formatted URL shown above a result title. */
export function ResultSource({
  label,
  meta,
  showFavicon,
  url,
  urlFormatting,
}: ResultSourceProps) {
  return (
    <div className="flex items-start gap-3">
      {showFavicon ? (
        <SiteFavicon
          key={meta.faviconUrl}
          hostname={meta.host}
          src={meta.faviconUrl}
        />
      ) : null}

      <div className="min-w-0 space-y-0.5">
        <p className="truncate text-sm leading-5 text-[var(--text-strong)]">
          {label}
        </p>
        <p className="truncate text-sm leading-5 text-[var(--text-soft-alt)]">
          {urlFormatting === "full" ? (
            url
          ) : urlFormatting === "host" ? (
            meta.host
          ) : (
            <>
              {`${meta.protocol}//${meta.host}/`}
              {meta.path ? (
                <span className="text-[var(--text-soft)]">
                  {" › "} {meta.path}
                </span>
              ) : null}
            </>
          )}
        </p>
      </div>
    </div>
  );
}
