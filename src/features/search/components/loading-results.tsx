import { Skeleton } from "@/components/ui/skeleton";
import type { SearchTab } from "@/features/search/types";

const imageRatios = [
  1.5, 0.8, 1.33, 1.78, 1, 1.5, 0.67, 1.6, 1.33, 1, 1.78, 1.5, 0.75, 1.4,
];
const resultKeys = ["first", "second", "third", "fourth", "fifth"];

/**
 * Marks that results are on their way. The placeholder and the light in the
 * search field show up for as long as one of these is on the page, so they
 * keep running when the page takes over from its loading state.
 */
export function ResultsPending() {
  return <span hidden data-loading-results="" />;
}

export function LoadingResults({ tab }: { tab: SearchTab }) {
  if (tab === "images") {
    return (
      <div className="while-loading appear-late flex flex-wrap gap-x-3 gap-y-5 [--row-height:120px] sm:gap-x-4 sm:gap-y-6 sm:[--row-height:180px]">
        {imageRatios.map((ratio, index) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: The placeholders never change.
            key={index}
            style={{
              flexBasis: `calc(var(--row-height) * ${ratio})`,
              flexGrow: ratio,
            }}
          >
            <Skeleton
              className="w-full rounded-2xl"
              style={{ aspectRatio: ratio }}
            />
            <Skeleton className="mt-3 h-3 w-1/2" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="while-loading appear-late space-y-9">
      {resultKeys.map((key) => (
        <div key={key} className="flex gap-5">
          {tab === "videos" ? (
            <Skeleton className="aspect-video w-[232px] shrink-0 rounded-2xl max-sm:hidden" />
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <Skeleton className="size-7 rounded-lg" />
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-2.5 w-40" />
              </div>
            </div>
            <Skeleton className="mt-3 h-5 w-3/5" />
            <Skeleton className="mt-3 h-3 w-full" />
            <Skeleton className="mt-2 h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
