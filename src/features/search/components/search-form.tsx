"use client";

import { type FormEvent, useTransition } from "react";

import { SearchInput } from "@/features/search/components/search-input";
import type { SearchTab } from "@/features/search/types";

type SearchFormProps = {
  autocompleteScope: string | null;
  defaultQuery: string;
  tab?: SearchTab;
  language?: string;
  timeRange?: string;
  safeSearch?: 0 | 1 | 2;
  size?: "hero" | "compact";
  focusOnLoad?: boolean;
  isBusy?: boolean;
  placeholder: string;
  onSearch: (params: URLSearchParams) => void;
};

export function SearchForm({
  autocompleteScope,
  defaultQuery,
  tab,
  language,
  timeRange,
  safeSearch,
  size = "compact",
  focusOnLoad,
  isBusy = false,
  placeholder,
  onSearch,
}: SearchFormProps) {
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();

    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string") {
        params.append(name, value);
      }
    }

    // There is nothing to search for yet.
    if (!params.get("q")?.trim()) {
      event.currentTarget.querySelector<HTMLInputElement>("[name=q]")?.focus();
      return;
    }

    startTransition(() => onSearch(params));
  }

  return (
    <form
      action="/search"
      method="GET"
      className="w-full"
      onSubmit={handleSubmit}
      aria-busy={isPending}
      data-search-navigation-pending={isPending ? "" : undefined}
    >
      {tab ? <input type="hidden" name="tab" value={tab} /> : null}
      {language ? (
        <input type="hidden" name="language" value={language} />
      ) : null}
      {timeRange ? (
        <input type="hidden" name="timeRange" value={timeRange} />
      ) : null}
      {safeSearch !== undefined ? (
        <input type="hidden" name="safeSearch" value={safeSearch} />
      ) : null}
      <SearchInput
        autocompleteScope={autocompleteScope}
        defaultValue={defaultQuery}
        placeholder={placeholder}
        size={size}
        focusOnLoad={focusOnLoad}
        isBusy={isBusy || isPending}
        pending={isPending}
      />
    </form>
  );
}
