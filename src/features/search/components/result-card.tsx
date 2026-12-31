"use client";

import { useLocale } from "next-intl";
import { memo } from "react";

import { ResultImage } from "@/features/search/components/result-image";
import {
  getResultMeta,
  ResultSource,
} from "@/features/search/components/result-source";
import { formatResultDate } from "@/features/search/lib/result-date";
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
  showThumbnails?: boolean;
  urlFormatting?: UrlFormattingMode;
};

export const ResultCard = memo(function ResultCard({
  compactDensity = false,
  faviconResolver = "google",
  openInNewTab = true,
  result,
  news = false,
  showFavicons = true,
  showThumbnails = true,
  urlFormatting = "pretty",
}: ResultCardProps) {
  const locale = useLocale();
  const meta = getResultMeta(result, faviconResolver);
  const engineNames = formatResultEngineNames(result);
  const publishedAt = news ? result.publishedAt : undefined;

  return (
    <article className="-m-3 flex items-start gap-5 rounded-3xl p-3 transition-colors has-key-focus:bg-field [contain-intrinsic-size:auto_140px] [content-visibility:auto]">
      <div className="min-w-0 flex-1">
        <a
          data-result=""
          href={result.openUrl ?? result.url}
          target={openInNewTab ? "_blank" : undefined}
          rel={openInNewTab ? "noreferrer noopener" : undefined}
          className="group/link block w-fit max-w-full scroll-my-28 text-link [--focus-fill:transparent] visited:text-visited"
        >
          <ResultSource
            label={(news && result.author) || getSiteLabel(meta.host)}
            meta={meta}
            showFavicon={showFavicons}
            url={result.url}
            urlFormatting={urlFormatting}
          />
          <h2 className="mt-1.5 text-[19px] leading-[1.3] tracking-[-0.011em] wrap-anywhere decoration-1 underline-offset-3 group-hover/link:underline sm:text-xl">
            {result.title}
          </h2>
        </a>

        {result.snippet || publishedAt ? (
          <p
            className={cn(
              "mt-1 text-sm text-body",
              compactDensity ? "line-clamp-2 leading-5" : "leading-[1.6]",
            )}
          >
            {publishedAt ? (
              <time dateTime={publishedAt} className="mr-2 text-foreground">
                {formatResultDate(publishedAt, locale)}
              </time>
            ) : null}
            {result.snippet}
          </p>
        ) : null}

        {engineNames ? (
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {engineNames}
          </p>
        ) : null}
      </div>

      {news && showThumbnails && result.thumbnailUrl ? (
        <ResultImage
          alt=""
          className="mt-1 size-22 shrink-0 rounded-2xl bg-muted object-cover sm:size-26"
          fallback={null}
          sources={[result.thumbnailUrl]}
        />
      ) : null}
    </article>
  );
});
