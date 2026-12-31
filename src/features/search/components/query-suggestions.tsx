"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import type { useSearchNavigation } from "@/features/search/components/use-search-navigation";
import { mergeSearchParams } from "@/features/search/lib/url-state";

export type SuggestionNavigation = Pick<
  ReturnType<typeof useSearchNavigation>,
  "target" | "startSearch"
>;

type QueryLinkProps = SuggestionNavigation & {
  query: string;
  className?: string;
  children: ReactNode;
};

/** Searches for `query` with the current tab and filters. */
export function QueryLink({
  query,
  target,
  startSearch,
  className,
  children,
}: QueryLinkProps) {
  const params = mergeSearchParams(target, { q: query, page: null });

  return (
    <Link
      href={`/search?${params}`}
      prefetch={false}
      onNavigate={(event) => {
        event.preventDefault();
        startSearch(params);
      }}
      className={className}
    >
      {children}
    </Link>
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
              className="flex min-h-10 items-center gap-2.5 rounded-xl bg-muted px-3 py-2 text-sm leading-5 transition-colors hover:bg-accent xl:bg-transparent xl:hover:bg-hover"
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
