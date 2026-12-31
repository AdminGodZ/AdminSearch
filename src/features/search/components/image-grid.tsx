"use client";

import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Globe,
  X,
} from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { Dialog as DialogPrimitive } from "radix-ui";
import {
  type CSSProperties,
  createContext,
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { ResultImage } from "@/features/search/components/result-image";
import { getFaviconUrl } from "@/features/search/components/result-source";
import { getImageRatio } from "@/features/search/lib/image-ratio";
import { formatResultEngineNames } from "@/features/search/lib/result-engines";
import { getSiteLabel } from "@/features/search/lib/site-label";
import type { SearchResult } from "@/features/search/types";
import { cn } from "@/lib/utils";

type ImageGridProps = {
  compactDensity?: boolean;
  faviconResolver?: string;
  /** Show just these, in full lines. The preview still has all results. */
  lines?: SearchResult[][];
  /** Smaller and without titles, for a card among other results. */
  isPart?: boolean;
  results: SearchResult[];
  showFavicons?: boolean;
  showThumbnails?: boolean;
};

function NoPreview({ label }: { label: string }) {
  return (
    <span className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
      {label}
    </span>
  );
}

function getSourceHost(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function ImagePreviewDialog({
  onCloseAutoFocus,
  onStep,
  openInNewTab,
  result,
}: {
  onCloseAutoFocus: () => void;
  onStep: (step: 1 | -1) => void;
  openInNewTab: boolean;
  result: SearchResult;
}) {
  const t = useTranslations("Search");
  const metadataRows = [
    { label: t("imageSource"), value: result.imageSource },
    { label: t("imageResolution"), value: result.resolution },
    { label: t("imageEngine"), value: formatResultEngineNames(result) },
  ].filter((item): item is { label: string; value: string } =>
    Boolean(item.value?.trim()),
  );

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
      <DialogPrimitive.Content
        className="fixed inset-x-0 bottom-0 z-50 flex h-[92dvh] flex-col overflow-hidden rounded-t-3xl bg-popover text-popover-foreground shadow-pop outline-none duration-200 ease-out data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-bottom-4 data-closed:animate-out data-closed:fade-out-0 side:inset-3 side:m-auto side:h-auto side:max-h-[820px] side:max-w-[1200px] side:flex-row side:rounded-3xl md:inset-6"
        onKeyDown={(event) => {
          if (
            event.shiftKey ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
          ) {
            return;
          }

          if (event.key === "ArrowLeft") onStep(-1);
          else if (event.key === "ArrowRight") onStep(1);
          else return;
          event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onCloseAutoFocus();
        }}
      >
        <div className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center bg-muted p-4 md:p-6">
          <ResultImage
            key={result.id}
            alt={result.title}
            className="appear h-full w-full object-contain"
            fallback={<NoPreview label={t("noPreview")} />}
            sources={[result.imageUrl, result.thumbnailUrl]}
          />
        </div>

        <div className="flex max-h-[max(42dvh,260px)] shrink-0 flex-col p-4 pt-3 side:max-h-none side:w-[46%] side:max-w-[340px] md:p-5">
          <div className="flex items-center justify-between">
            <div className="-ml-2 flex">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onStep(-1)}
                aria-label={t("previousImage")}
              >
                <ChevronLeft className="size-5" strokeWidth={1.75} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onStep(1)}
                aria-label={t("nextImage")}
              >
                <ChevronRight className="size-5" strokeWidth={1.75} />
              </Button>
            </div>
            <DialogPrimitive.Close asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="-mr-2"
                aria-label={t("closeImagePreview")}
              >
                <X className="size-5" strokeWidth={1.75} />
              </Button>
            </DialogPrimitive.Close>
          </div>

          {/* The key starts the next image at the top of its details. */}
          <div
            key={result.id}
            className="mt-2 min-h-0 flex-1 overflow-y-auto md:mt-4"
          >
            <DialogPrimitive.Title className="text-lg leading-6 font-medium tracking-[-0.011em] wrap-anywhere">
              {result.title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description
              className={cn(
                "mt-2 text-sm leading-[1.6] text-body",
                !result.snippet && "sr-only",
              )}
            >
              {result.snippet ?? t("imagePreviewDescription")}
            </DialogPrimitive.Description>

            <dl className="mt-4 space-y-2 text-[13px] leading-5">
              {metadataRows.map((item) => (
                <div key={item.label} className="flex gap-3">
                  <dt className="w-24 shrink-0 text-muted-foreground">
                    {item.label}
                  </dt>
                  <dd className="min-w-0 wrap-anywhere">{item.value}</dd>
                </div>
              ))}
            </dl>
          </div>

          <a
            href={result.url}
            target={openInNewTab ? "_blank" : undefined}
            rel={openInNewTab ? "noreferrer noopener" : undefined}
            className="mt-4 flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground [--focus-fill:var(--vivid)] transition-[background-color,scale] duration-150 ease-out hover:bg-primary/88 active:scale-[0.98]"
          >
            <span className="truncate">
              {t("openImageSource", { host: getSourceHost(result.url) })}
            </span>
            <ExternalLink className="size-4 shrink-0" />
          </a>
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

function ImageFavicon({
  faviconResolver,
  url,
}: {
  faviconResolver: string;
  url: string;
}) {
  const [failed, setFailed] = useState(false);
  let faviconUrl: string | undefined;

  try {
    faviconUrl = getFaviconUrl(new URL(url).hostname, faviconResolver);
  } catch {
    // An address without a host has no icon.
  }

  if (!faviconUrl || failed) {
    return <Globe className="size-3.5 shrink-0 text-muted-foreground" />;
  }

  return (
    <Image
      src={faviconUrl}
      alt=""
      width={14}
      height={14}
      unoptimized
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className="size-3.5 shrink-0 rounded-[3px] object-contain"
      onError={() => setFailed(true)}
    />
  );
}

type SelectImage = (result: SearchResult, opener: HTMLButtonElement) => void;

type ImageResultTileProps = {
  ariaLabel: string;
  className?: string;
  faviconResolver: string;
  isPart: boolean;
  noPreviewLabel: string;
  onSelect: SelectImage;
  previewHiddenLabel: string;
  result: SearchResult;
  showFavicons: boolean;
  showThumbnails: boolean;
};

const ImageResultTile = memo(function ImageResultTile({
  ariaLabel,
  className,
  faviconResolver,
  isPart,
  noPreviewLabel,
  onSelect,
  previewHiddenLabel,
  result,
  showFavicons,
  showThumbnails,
}: ImageResultTileProps) {
  const ratio = getImageRatio(result.resolution);

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      data-image-id={result.id}
      data-result={isPart ? undefined : ""}
      onClick={(event) => onSelect(result, event.currentTarget)}
      // Widths follow the shape of the images, so a row ends up with one
      // height and fills the full width without cropping anything.
      style={{ "--ratio": ratio } as CSSProperties}
      className={cn(
        "group min-w-0 grow-(--ratio) basis-[calc(var(--row-height)*var(--ratio))] cursor-pointer scroll-my-28 rounded-2xl text-left [--focus-fill:transparent]",
        className,
      )}
    >
      <span
        className={cn(
          "block aspect-(--ratio) w-full overflow-hidden bg-muted transition-[filter] duration-150 group-hover:brightness-90 group-key-focus:brightness-75",
          isPart ? "rounded-xl" : "rounded-2xl",
        )}
      >
        {!showThumbnails ? (
          <NoPreview label={previewHiddenLabel} />
        ) : (
          <ResultImage
            alt={result.title}
            className="h-full w-full object-cover"
            fallback={<NoPreview label={noPreviewLabel} />}
            sources={[result.thumbnailUrl, result.imageUrl]}
          />
        )}
      </span>
      <span
        className={cn(
          "flex items-center gap-1.5 text-xs leading-4 text-muted-foreground",
          isPart ? "mt-1.5" : "mt-2",
        )}
      >
        {showFavicons ? (
          <ImageFavicon
            key={`${faviconResolver}:${result.url}`}
            faviconResolver={faviconResolver}
            url={result.url}
          />
        ) : null}
        <span className="truncate">
          {isPart
            ? (result.imageSource ?? getSiteLabel(getSourceHost(result.url)))
            : getSourceHost(result.url)}
        </span>
      </span>
      {isPart ? null : (
        <span className="mt-0.5 block truncate text-[13px] leading-5 text-foreground group-key-focus:text-link group-key-focus:underline">
          {result.title}
        </span>
      )}
    </button>
  );
});

const ImagePreviewContext = createContext<{
  onSelect: SelectImage;
  resultsRef: RefObject<SearchResult[]>;
} | null>(null);

function findTile(id: string) {
  return document.querySelector<HTMLButtonElement>(
    `[data-image-id="${CSS.escape(id)}"]`,
  );
}

/** Owns the preview dialog, so it stays open while the grid below changes. */
export function ImagePreviewRoot({
  children,
  openInNewTab,
}: {
  children: ReactNode;
  openInNewTab: boolean;
}) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedResult, setSelectedResult] = useState<SearchResult | null>(
    null,
  );
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const resultsRef = useRef<SearchResult[]>([]);
  const context = useMemo(
    () => ({
      onSelect: (result: SearchResult, opener: HTMLButtonElement) => {
        openerRef.current = opener;
        setSelectedResult(result);
        setDialogOpen(true);
      },
      resultsRef,
    }),
    [],
  );
  const step = useCallback(
    (offset: 1 | -1) => {
      const results = resultsRef.current;
      const index = results.findIndex(({ id }) => id === selectedResult?.id);
      const next = results[index + offset];

      if (index < 0 || !next) {
        return;
      }

      // The page follows along, so closing the preview ends at this image.
      openerRef.current = findTile(next.id);
      openerRef.current?.scrollIntoView({ block: "nearest" });
      setSelectedResult(next);
    },
    [selectedResult?.id],
  );

  return (
    <DialogPrimitive.Root open={dialogOpen} onOpenChange={setDialogOpen}>
      <ImagePreviewContext.Provider value={context}>
        {children}
      </ImagePreviewContext.Provider>
      {selectedResult ? (
        <ImagePreviewDialog
          onCloseAutoFocus={() => {
            const opener = openerRef.current;
            if (opener?.isConnected) opener.focus();
            else
              (
                findTile(selectedResult.id) ??
                document.querySelector<HTMLButtonElement>("[data-image-id]")
              )?.focus();
            openerRef.current = null;
            setSelectedResult(null);
          }}
          onStep={step}
          openInNewTab={openInNewTab}
          result={selectedResult}
        />
      ) : null}
    </DialogPrimitive.Root>
  );
}

export function ImageGrid({
  compactDensity = false,
  faviconResolver = "google",
  isPart = false,
  lines,
  results,
  showFavicons = true,
  showThumbnails = true,
}: ImageGridProps) {
  const t = useTranslations("Search");
  const noPreviewLabel = t("noPreview");
  const previewHiddenLabel = t("previewHidden");
  const preview = useContext(ImagePreviewContext);
  if (!preview) throw new Error("ImageGrid requires ImagePreviewRoot");
  const { onSelect, resultsRef } = preview;

  useEffect(() => {
    resultsRef.current = results;
  }, [results, resultsRef]);

  const showTile = (result: SearchResult) => (
    <ImageResultTile
      key={result.id}
      ariaLabel={t("openImagePreview", { title: result.title })}
      className={lines && "max-sm:shrink-0 max-sm:grow-0 sm:basis-0"}
      faviconResolver={faviconResolver}
      isPart={isPart}
      noPreviewLabel={noPreviewLabel}
      onSelect={onSelect}
      previewHiddenLabel={previewHiddenLabel}
      result={result}
      showFavicons={showFavicons}
      showThumbnails={showThumbnails}
    />
  );
  const gaps = cn(
    isPart
      ? "gap-x-2 gap-y-3 [--row-height:112px]"
      : compactDensity
        ? "gap-x-2 gap-y-3 [--row-height:96px] sm:[--row-height:140px]"
        : "gap-x-3 gap-y-5 [--row-height:120px] sm:gap-x-4 sm:gap-y-6 sm:[--row-height:180px]",
  );

  if (lines) {
    return (
      // One long line on a phone, which scrolls.
      <div
        className={cn(
          "flex max-sm:-mx-2 max-sm:overflow-x-auto max-sm:px-2 max-sm:[scrollbar-width:none] sm:flex-col",
          gaps,
        )}
      >
        {lines.map((line) => (
          <div
            key={line[0]?.id}
            className={cn("max-sm:contents sm:flex", gaps)}
          >
            {line.map(showTile)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={cn("flex flex-wrap", gaps)}>
      {results.map(showTile)}
      {/* Takes up the rest of the last row, which would be blown up. */}
      <span aria-hidden="true" className="grow-[999]" />
    </div>
  );
}
