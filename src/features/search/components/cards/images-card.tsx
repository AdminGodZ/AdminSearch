"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import type { SiteOptions } from "@/features/search/components/cards/site-offers";
import {
  ImageGrid,
  ImagePreviewRoot,
} from "@/features/search/components/image-grid";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { splitIntoLines } from "@/features/search/lib/image-ratio";
import type {
  ImageItem,
  ImagesCard,
  SearchResult,
} from "@/features/search/types";

function toResult({
  height,
  image,
  page,
  picture,
  title,
  width,
}: ImageItem): SearchResult {
  return {
    id: picture,
    kind: "image",
    title,
    url: page.url ?? "",
    imageUrl: image,
    thumbnailUrl: picture,
    imageSource: page.site,
    resolution: `${width} × ${height}`,
    engine: "google",
  };
}

/** Pictures of the subject of the search, with the same preview as in a search for images. */
export function ImagesCardPanel({
  card: { after, images },
  faviconResolver,
  navigation,
  openInNewTab,
  showFavicons,
  showThumbnails,
}: SiteOptions & {
  card: ImagesCard & { after?: number };
  navigation: SuggestionNavigation;
  showThumbnails: boolean;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const results = images.map(toResult);
  // Above the results they are what somebody has searched for.
  const lines = splitIntoLines(results, after ? 1 : 2);

  // There is nothing else to it.
  if (!showThumbnails) return null;

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={t("imagesTitle")}>
        <QueryLink
          {...navigation}
          tab="images"
          className="shrink-0 text-[13px] leading-6 text-link decoration-1 underline-offset-3 hover:underline"
        >
          {t("imagesMore")}
        </QueryLink>
      </CardHeader>
      <div className="-mx-2 mt-3 rounded-2xl bg-raised p-2">
        <ImagePreviewRoot openInNewTab={openInNewTab}>
          <ImageGrid
            isPart
            lines={isOpen ? undefined : lines}
            faviconResolver={faviconResolver}
            results={results}
            showFavicons={showFavicons}
          />
        </ImagePreviewRoot>
      </div>
      {results.length > lines.flat().length ? (
        <ShowAllButton
          count={results.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
        />
      ) : null}
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
