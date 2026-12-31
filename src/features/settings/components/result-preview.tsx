"use client";

import { useTranslations } from "next-intl";

import {
  getResultMeta,
  ResultSource,
} from "@/features/search/components/result-source";
import { getSiteLabel } from "@/features/search/lib/site-label";
import {
  normalizeUrlFormattingMode,
  type SettingsState,
} from "@/features/settings/lib/preferences";
import { cn } from "@/lib/utils";

/**
 * A result as the settings below make it look. It has the same height either
 * way, so a switch does not move away from the pointer.
 */
export function ResultPreview({
  settings: { compactDensity, faviconResolver, showFavicons, urlFormatting },
}: {
  settings: SettingsState;
}) {
  const t = useTranslations("Settings");
  const url = t("results.example.url");
  const meta = getResultMeta({ url }, faviconResolver);

  return (
    <div aria-hidden="true" className="min-h-46 select-none sm:min-h-36">
      <ResultSource
        label={getSiteLabel(meta.host)}
        meta={meta}
        showFavicon={showFavicons}
        url={url}
        urlFormatting={normalizeUrlFormattingMode(urlFormatting)}
      />
      <p className="mt-1.5 text-[19px] leading-[1.3] tracking-[-0.011em] text-link sm:text-xl">
        {t("results.example.title")}
      </p>
      <p
        className={cn(
          "mt-1 text-sm text-body",
          compactDensity ? "line-clamp-2 leading-5" : "leading-[1.6]",
        )}
      >
        {t("results.example.text")}
      </p>
    </div>
  );
}
