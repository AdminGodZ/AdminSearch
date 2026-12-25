"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { startTransition, useOptimistic } from "react";

import {
  mergeSearchParams,
  type QueryParamUpdates,
} from "@/features/search/lib/url-state";

/**
 * The router reports a new URL only once its page has arrived. Until then,
 * the search form, tabs and filters have to build on the pending URL: a change
 * based on the old one would silently undo the change before it.
 */
export function useSearchNavigation() {
  const router = useRouter();
  const committed = useSearchParams().toString();
  const [target, setTarget] = useOptimistic(committed);
  const [isPushing, setIsPushing] = useOptimistic(false);

  function navigate(next: string, push: boolean) {
    startTransition(() => {
      setTarget(next);

      // A change that overtakes a new search takes over its history entry
      // instead of replacing the page the user searched from.
      if (push || isPushing) {
        setIsPushing(true);
        router.push(`/search?${next}`);
      } else {
        router.replace(`/search?${next}`, { scroll: false });
      }
    });
  }

  function startSearch(params: URLSearchParams) {
    const next = params.toString();

    if (next === committed && next === target) {
      router.refresh();
    } else {
      navigate(next, true);
    }
  }

  function changeSearch(updates: QueryParamUpdates) {
    navigate(
      mergeSearchParams(target, { ...updates, page: null }).toString(),
      false,
    );
  }

  return { target, startSearch, changeSearch };
}
