import { memo } from "react";
import {
  getResultMeta,
  ResultSource,
} from "@/features/search/components/result-source";
import { formatResultEngineNames } from "@/features/search/lib/result-engines";
import type { SearchResult } from "@/features/search/types";
import type { UrlFormattingMode } from "@/features/settings/lib/preferences";
import { cn } from "@/lib/utils";

type ResultCardProps = {
  compactDensity?: boolean;
  faviconResolver?: string;
  openInNewTab?: boolean;
  result: SearchResult;
  news?: boolean;
  showFavicons?: boolean;
  urlFormatting?: UrlFormattingMode;
};

const COMMON_TLDS = new Set([
  "com",
  "org",
  "net",
  "io",
  "co",
  "dev",
  "app",
  "ai",
  "gg",
  "tv",
]);

const platformNames = new Map<string, string>([
  ["about", "Google"],
  ["chatgpt", "ChatGPT"],
  ["github", "GitHub"],
  ["google", "Google"],
  ["reddit", "Reddit"],
  ["stackexchange", "Stack Exchange"],
  ["stackoverflow", "Stack Overflow"],
  ["wikipedia", "Wikipedia"],
  ["x", "X"],
  ["youtube", "YouTube"],
]);

function toTitleCase(value: string) {
  return value
    .split(/[-_]/u)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function getPlatformLabel(host: string) {
  const segments = host.split(".").filter(Boolean);

  for (const segment of segments) {
    const normalized = segment.toLowerCase();
    const mapped = platformNames.get(normalized);

    if (mapped) {
      return mapped;
    }
  }

  const fallbackSegment =
    segments.length >= 2 && COMMON_TLDS.has(segments.at(-1) ?? "")
      ? segments.at(-2)
      : segments[0];

  return fallbackSegment ? toTitleCase(fallbackSegment) : host;
}

export const ResultCard = memo(function ResultCard({
  compactDensity = false,
  faviconResolver = "google",
  openInNewTab = true,
  result,
  news = false,
  showFavicons = true,
  urlFormatting = "pretty",
}: ResultCardProps) {
  const meta = getResultMeta(result, faviconResolver);
  const engineNames = formatResultEngineNames(result);

  return (
    <article className="max-w-4xl space-y-1 [contain-intrinsic-size:auto_160px] [content-visibility:auto]">
      <ResultSource
        label={(news && result.author) || getPlatformLabel(meta.host)}
        meta={meta}
        showFavicon={showFavicons}
        url={result.url}
        urlFormatting={urlFormatting}
      />

      <h2 className="text-[20px] leading-tight font-normal tracking-tight">
        <a
          href={result.url}
          target={openInNewTab ? "_blank" : undefined}
          rel={openInNewTab ? "noreferrer noopener" : undefined}
          className="text-primary transition-colors hover:underline"
        >
          {result.title}
        </a>
      </h2>

      {result.snippet ? (
        <p
          className={cn(
            "text-[14px] text-[var(--text-body)]",
            compactDensity ? "leading-5" : "leading-6",
          )}
        >
          {news && result.publishedAt ? (
            <time
              dateTime={result.publishedAt}
              className="text-muted-foreground"
            >
              {result.publishedAt.slice(0, 10)} ·{" "}
            </time>
          ) : null}
          {result.snippet}
        </p>
      ) : null}

      {engineNames ? (
        <p className="text-[13px] leading-5 text-[var(--text-engine)]">
          - {engineNames}
        </p>
      ) : null}
    </article>
  );
});
