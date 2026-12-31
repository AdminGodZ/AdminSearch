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
    <p className="text-[15px] leading-6 text-[var(--text-body)]">
      {t.rich("didYouMean", {
        query: correction,
        link: (text) => (
          <QueryLink
            {...navigation}
            query={correction}
            className="font-medium text-primary hover:underline"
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
    <nav aria-labelledby="related-searches" className="space-y-3">
      <h2
        id="related-searches"
        className="text-sm font-medium text-[var(--text-strong)]"
      >
        {t("relatedSearches")}
      </h2>
      <ul className="flex flex-wrap gap-2 xl:flex-col xl:gap-0.5">
        {suggestions.map((suggestion) => (
          <li key={suggestion} className="min-w-0 max-w-full">
            <QueryLink
              {...navigation}
              query={suggestion}
              className="flex min-h-9 items-center gap-2.5 rounded-full bg-[var(--control-bg)] px-3.5 py-1.5 text-sm leading-5 text-[var(--text-body)] transition-colors hover:bg-[var(--control-hover)] hover:text-foreground xl:rounded-xl xl:bg-transparent"
            >
              <Search
                aria-hidden="true"
                className="size-3.5 shrink-0 text-[var(--text-soft-alt)]"
              />
              <span className="min-w-0 break-words">{suggestion}</span>
            </QueryLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
