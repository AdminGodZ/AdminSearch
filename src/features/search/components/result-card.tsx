import { memo } from "react";
import {
  getResultMeta,
  ResultSource,
} from "@/features/search/components/result-source";
import { formatResultEngineNames } from "@/features/search/lib/result-engines";
import { getSiteLabel } from "@/features/search/lib/site-label";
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
  const publishedAt = news ? result.publishedAt : undefined;

  return (
    <article className="max-w-4xl space-y-1 [contain-intrinsic-size:auto_160px] [content-visibility:auto]">
      <ResultSource
        label={(news && result.author) || getSiteLabel(meta.host)}
        meta={meta}
        showFavicon={showFavicons}
        url={result.url}
        urlFormatting={urlFormatting}
      />

      <h2 className="text-[20px] leading-tight font-normal tracking-tight">
        <a
          href={result.openUrl ?? result.url}
          target={openInNewTab ? "_blank" : undefined}
          rel={openInNewTab ? "noreferrer noopener" : undefined}
          className="text-primary transition-colors hover:underline"
        >
          {result.title}
        </a>
      </h2>

      {result.snippet || publishedAt ? (
        <p
          className={cn(
            "text-[14px] text-[var(--text-body)]",
            compactDensity ? "leading-5" : "leading-6",
          )}
        >
          {publishedAt ? (
            <time dateTime={publishedAt} className="text-muted-foreground">
              {publishedAt.slice(0, 10)}
              {result.snippet ? " · " : null}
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
