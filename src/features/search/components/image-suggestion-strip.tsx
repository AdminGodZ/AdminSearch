"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { ResultImage } from "@/features/search/components/result-image";
import type { useSearchNavigation } from "@/features/search/components/use-search-navigation";
import { mergeSearchParams } from "@/features/search/lib/url-state";
import { cn } from "@/lib/utils";

export type SuggestionNavigation = Pick<
  ReturnType<typeof useSearchNavigation>,
  "target" | "startSearch"
>;

/** Moves the row along for a mouse. Keys and touch scroll it by themselves. */
function ScrollButton({
  direction,
  onClick,
}: {
  direction: 1 | -1;
  onClick: () => void;
}) {
  const t = useTranslations("Search");
  const Icon = direction < 0 ? ChevronLeft : ChevronRight;

  return (
    <button
      type="button"
      tabIndex={-1}
      onClick={onClick}
      aria-label={t(direction < 0 ? "previousSuggestions" : "nextSuggestions")}
      className={cn(
        "appear absolute top-1/2 z-10 hidden size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-popover text-foreground shadow-pop pointer-fine:flex",
        direction < 0 ? "left-0" : "right-0",
      )}
    >
      <Icon className="size-4.5" strokeWidth={1.75} />
    </button>
  );
}

/** Related image searches in one row that scrolls sideways. */
export function ImageSuggestionStrip({
  suggestions,
  thumbnails,
  target,
  startSearch,
}: {
  suggestions: string[];
  thumbnails: Array<string | undefined>;
} & SuggestionNavigation) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState({ before: false, after: false });

  useEffect(() => {
    const row = rowRef.current;

    if (!row) {
      return;
    }

    const update = () => {
      const before = row.scrollLeft > 4;
      const after = row.scrollLeft + row.clientWidth < row.scrollWidth - 4;

      setHidden((current) =>
        current.before === before && current.after === after
          ? current
          : { before, after },
      );
    };

    const observer = new ResizeObserver(update);
    observer.observe(row);
    for (const suggestion of row.children) observer.observe(suggestion);
    row.addEventListener("scroll", update, { passive: true });

    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", update);
    };
  }, []);

  function scroll(direction: 1 | -1) {
    const row = rowRef.current;

    row?.scrollBy({ left: direction * row.clientWidth * 0.8 });
  }

  return (
    <div className="relative">
      {hidden.before ? (
        <ScrollButton direction={-1} onClick={() => scroll(-1)} />
      ) : null}
      {hidden.after ? (
        <ScrollButton direction={1} onClick={() => scroll(1)} />
      ) : null}
      <div
        ref={rowRef}
        className="-mx-4 flex scroll-smooth motion-reduce:scroll-auto gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:-mx-6 md:px-6"
      >
        {suggestions.slice(0, 16).map((suggestion, index) => {
          const params = mergeSearchParams(target, {
            q: suggestion,
            page: null,
          });

          return (
            <Link
              key={suggestion}
              href={`/search?${params}`}
              prefetch={false}
              onNavigate={(event) => {
                event.preventDefault();
                startSearch(params);
              }}
              className="flex h-10 max-w-[240px] shrink-0 items-center gap-2 rounded-full bg-muted pr-4 pl-1 text-[13px] font-medium transition-colors hover:bg-accent"
            >
              <span className="size-8 shrink-0 overflow-hidden rounded-full bg-accent">
                <ResultImage
                  alt=""
                  className="h-full w-full object-cover"
                  fallback={null}
                  sources={[thumbnails[index]]}
                />
              </span>
              <span className="truncate">{suggestion}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
