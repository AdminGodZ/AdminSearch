"use client";

import { useRouter } from "next/navigation";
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
  placeholder: string;
};

export function SearchForm({
  autocompleteScope,
  defaultQuery,
  tab,
  language,
  timeRange,
  safeSearch,
  size = "compact",
  placeholder,
}: SearchFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const destination = new URL(form.action, window.location.href);

    if (destination.origin !== window.location.origin) {
      return;
    }

    const params = new URLSearchParams();

    for (const [name, value] of new FormData(form)) {
      if (typeof value === "string") {
        params.append(name, value);
      }
    }

    destination.search = params.toString();
    const href = `${destination.pathname}${destination.search}${destination.hash}`;
    const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    event.preventDefault();

    startTransition(() => {
      if (href === currentHref) {
        router.refresh();
        return;
      }

      router.push(href);
    });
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
        key={defaultQuery}
        defaultValue={defaultQuery}
        placeholder={placeholder}
        size={size}
        pending={isPending}
      />
    </form>
  );
}
