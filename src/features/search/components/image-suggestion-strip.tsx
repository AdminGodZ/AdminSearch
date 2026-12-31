import Link from "next/link";

import { ResultImage } from "@/features/search/components/result-image";
import type { useSearchNavigation } from "@/features/search/components/use-search-navigation";
import { mergeSearchParams } from "@/features/search/lib/url-state";

export type SuggestionNavigation = Pick<
  ReturnType<typeof useSearchNavigation>,
  "target" | "startSearch"
>;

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
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:-mx-6 md:px-6">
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
  );
}
