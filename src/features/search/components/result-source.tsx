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

/** The site of an address, as people write it. */
export function hostOf(url: string) {
  return URL.parse(url)?.hostname.replace(/^www\./u, "") ?? url;
}

export type ResultMeta = {
  faviconUrl?: string;
  host: string;
  /** The parts of the address after the host, in a readable form. */
  trail: string[];
};

function readable(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function getResultMeta(
  result: Pick<SearchResult, "displayUrl" | "source" | "url">,
  faviconResolver: string,
): ResultMeta {
  try {
    const parsed = new URL(result.url);

    return {
      faviconUrl: getFaviconUrl(parsed.hostname, faviconResolver),
      host: parsed.hostname.replace(/^www\./u, ""),
      trail: `${parsed.pathname}${parsed.search}${parsed.hash}`
        .split("/")
        .filter(Boolean)
        .map(readable),
    };
  } catch {
    return {
      host: result.source ?? result.displayUrl ?? result.url,
      trail: [],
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
    <span className="flex items-center gap-3">
      {showFavicon ? (
        <SiteFavicon key={meta.faviconUrl} src={meta.faviconUrl} />
      ) : null}

      <span className="block min-w-0">
        <span className="block truncate text-sm leading-5 text-foreground">
          {label}
        </span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">
          {urlFormatting === "full"
            ? url
            : urlFormatting === "host"
              ? meta.host
              : [meta.host, ...meta.trail].join(" › ")}
        </span>
      </span>
    </span>
  );
}
