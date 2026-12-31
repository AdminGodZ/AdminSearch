"use client";

import { useLocale, useTranslations } from "next-intl";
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

type VideoResultCardProps = {
  compactDensity?: boolean;
  faviconResolver?: string;
  openInNewTab?: boolean;
  result: SearchResult;
  showFavicons?: boolean;
  showThumbnails?: boolean;
  urlFormatting?: UrlFormattingMode;
};

function NoThumbnail({ label }: { label: string }) {
  return (
    <span className="flex h-full items-center justify-center text-xs text-muted-foreground">
      {label}
    </span>
  );
}

export const VideoResultCard = memo(function VideoResultCard({
  compactDensity = false,
  faviconResolver = "google",
  openInNewTab = true,
  result,
  showFavicons = true,
  showThumbnails = true,
  urlFormatting = "pretty",
}: VideoResultCardProps) {
  const locale = useLocale();
  const t = useTranslations("Search");
  const meta = getResultMeta(result, faviconResolver);
  const engineNames = formatResultEngineNames(result);
  const publishedAt = formatResultDate(result.publishedAt, locale);

  return (
    <article
      className={cn(
        "-m-3 flex flex-col gap-3 rounded-3xl p-3 transition-colors has-key-focus:bg-field [contain-intrinsic-size:auto_160px] [content-visibility:auto] sm:flex-row sm:gap-5",
        compactDensity && "sm:gap-4",
      )}
    >
      {/* biome-ignore lint/a11y/useAnchorContent: The title next to it is the same link, and one is enough for keyboards and screen readers. */}
      <a
        href={result.url}
        target={openInNewTab ? "_blank" : undefined}
        rel={openInNewTab ? "noreferrer noopener" : undefined}
        tabIndex={-1}
        aria-hidden="true"
        className="relative block aspect-video w-full shrink-0 self-start overflow-hidden rounded-2xl bg-muted sm:w-[232px]"
      >
        {showThumbnails ? (
          <ResultImage
            alt=""
            className="h-full w-full object-cover"
            fallback={<NoThumbnail label={t("noThumbnail")} />}
            sources={[result.thumbnailUrl]}
          />
        ) : (
          <NoThumbnail label={t("previewHidden")} />
        )}
        {result.duration ? (
          <span className="absolute right-1.5 bottom-1.5 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-medium text-white tabular-nums">
            {result.duration}
          </span>
        ) : null}
      </a>

      <div className="min-w-0 flex-1">
        <a
          data-result=""
          href={result.url}
          target={openInNewTab ? "_blank" : undefined}
          rel={openInNewTab ? "noreferrer noopener" : undefined}
          className="group/link block w-fit max-w-full scroll-my-28 text-link [--focus-fill:transparent] visited:text-visited"
        >
          <ResultSource
            label={getSiteLabel(meta.host)}
            meta={meta}
            showFavicon={showFavicons}
            url={result.url}
            urlFormatting={urlFormatting}
          />
          <h2 className="mt-1.5 line-clamp-2 text-lg leading-[1.3] tracking-[-0.011em] wrap-anywhere decoration-1 underline-offset-3 group-hover/link:underline">
            {result.title}
          </h2>
        </a>

        {result.snippet ? (
          <p className="mt-1 line-clamp-2 text-sm leading-5 text-body">
            {result.snippet}
          </p>
        ) : null}

        {result.author || publishedAt ? (
          <p className="mt-1 flex flex-wrap gap-x-3 text-[13px] leading-5 text-body">
            {result.author ? <span>{result.author}</span> : null}
            {publishedAt ? <span>{publishedAt}</span> : null}
          </p>
        ) : null}

        {engineNames ? (
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            {engineNames}
          </p>
        ) : null}
      </div>
    </article>
  );
});
