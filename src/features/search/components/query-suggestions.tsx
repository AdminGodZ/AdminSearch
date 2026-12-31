"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";

import type { useSearchNavigation } from "@/features/search/components/use-search-navigation";
import { mergeSearchParams } from "@/features/search/lib/url-state";
import type { SearchTab } from "@/features/search/types";

export type SuggestionNavigation = Pick<
  ReturnType<typeof useSearchNavigation>,
  "target" | "startSearch"
>;

type QueryLinkProps = SuggestionNavigation &
  Omit<ComponentProps<typeof Link>, "href" | "onNavigate" | "prefetch"> & {
    /** Without one, the search on screen. */
    query?: string;
    tab?: SearchTab;
  };

/** Searches for `query` with the current filters, in the current tab or another. */
export function QueryLink({
  query,
  tab,
  target,
  startSearch,
  ...props
}: QueryLinkProps) {
  const params = mergeSearchParams(target, {
    ...(query ? { q: query } : {}),
    ...(tab ? { tab } : {}),
    page: null,
  });

  return (
    <Link
      {...props}
      href={`/search?${params}`}
      prefetch={false}
      onNavigate={(event) => {
        event.preventDefault();
        startSearch(params);
      }}
    />
  );
}

export function QueryCorrection({
  correction,
  ...navigation
}: SuggestionNavigation & { correction: string }) {
  const t = useTranslations("Search");

  return (
    <p className="text-[15px] leading-6 text-body">
      {t.rich("didYouMean", {
        query: correction,
        link: (text) => (
          <QueryLink
            {...navigation}
            query={correction}
            className="text-link decoration-1 underline-offset-3 hover:underline"
          >
            {text}
          </QueryLink>
        ),
      })}
    </p>
  );
}

export function RelatedSearches({
  suggestions,
  ...navigation
}: SuggestionNavigation & { suggestions: string[] }) {
  const t = useTranslations("Search");

  return (
    <nav aria-labelledby="related-searches" className="space-y-2.5">
      <h2
        id="related-searches"
        className="text-[13px] leading-5 text-muted-foreground"
      >
        {t("relatedSearches")}
      </h2>
      <ul className="flex flex-wrap gap-2 xl:-mx-3 xl:flex-col xl:gap-0">
        {suggestions.map((suggestion) => (
          <li key={suggestion} className="min-w-0 max-w-full">
            <QueryLink
              {...navigation}
              query={suggestion}
              className="flex min-h-10 items-center gap-2.5 rounded-bar bg-muted px-3.5 py-2 text-sm leading-5 transition-colors hover:bg-accent xl:bg-transparent xl:hover:bg-hover"
            >
              <Search
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <span className="min-w-0 break-words">{suggestion}</span>
            </QueryLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
