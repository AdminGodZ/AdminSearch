"use client";

import { useTranslations } from "next-intl";

import { BrandLink } from "@/components/site/brand";
import { HeaderActions } from "@/components/site/header";
import { Filters } from "@/features/search/components/filters";
import { SearchForm } from "@/features/search/components/search-form";
import { SearchTabs } from "@/features/search/components/search-tabs";
import type { useSearchNavigation } from "@/features/search/components/use-search-navigation";
import type { SearchPageState } from "@/features/search/lib/url-state";

type SearchPageHeaderProps = SearchPageState & {
  autocompleteScope: string | null;
  /** Another search was asked for, and its page is on the way. */
  isBusy: boolean;
} & Pick<
    ReturnType<typeof useSearchNavigation>,
    "startSearch" | "changeSearch"
  >;

export function SearchPageHeader({
  autocompleteScope,
  currentQuery,
  currentTab,
  currentLanguage,
  currentTimeRange,
  currentSafeSearch,
  isBusy,
  startSearch,
  changeSearch,
}: SearchPageHeaderProps) {
  const t = useTranslations("Search");

  return (
    <>
      {/* On phones the row with the logo scrolls away and the field stays. It
          comes back while the keyboard focus is in it. */}
      <header className="scroll-edge sticky -top-14 z-30 [:root:not([data-pointer])_&:has([data-top-row]_:focus-visible)]:top-0 grid grid-cols-[1fr_auto] items-center bg-background px-4 pb-2 md:top-0 md:h-18 md:grid-cols-[160px_minmax(0,692px)_1fr] md:px-6 md:pb-0">
        <div data-top-row="" className="flex h-14 items-center">
          <BrandLink />
        </div>
        <HeaderActions className="md:order-last md:ml-4 md:justify-self-end" />
        <div className="max-md:col-span-2">
          <SearchForm
            autocompleteScope={autocompleteScope}
            defaultQuery={currentQuery}
            tab={currentTab}
            language={currentLanguage}
            timeRange={currentTimeRange}
            safeSearch={currentSafeSearch}
            size="compact"
            isBusy={isBusy}
            placeholder={t("searchPlaceholder")}
            onSearch={startSearch}
          />
        </div>
      </header>

      <div className="@container/tools px-4 pt-1 pb-1 md:pr-6 md:pl-[204px]">
        <div className="max-w-[652px]">
          <SearchTabs
            tab={currentTab}
            className="justify-between md:-ml-5"
            onTabChange={(tab) => changeSearch({ tab })}
            trailingContent={
              <Filters
                language={currentLanguage}
                timeRange={currentTimeRange}
                safeSearch={currentSafeSearch}
                onChange={changeSearch}
              />
            }
          />
        </div>
      </div>
    </>
  );
}
