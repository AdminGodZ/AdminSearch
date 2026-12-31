"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { SearchForm } from "@/features/search/components/search-form";
import { SearchTabs } from "@/features/search/components/search-tabs";
import type { SearchTab } from "@/features/search/types";
import {
  getAutocompleteScope,
  getSearchPreferenceDefaults,
  type PersistedPreferences,
} from "@/features/settings/lib/preferences";
import { useSyncedPreferences } from "@/features/settings/lib/preferences-client";

/** The field and the tabs of the results page, before there are results. */
export function HomeSearchFormClient({
  initialPreferences,
}: {
  initialPreferences: PersistedPreferences;
}) {
  const t = useTranslations("Home");
  const router = useRouter();
  const preferences = useSyncedPreferences(initialPreferences);

  const defaults = useMemo(
    () => getSearchPreferenceDefaults(preferences.settings),
    [preferences.settings],
  );

  const [chosenTab, setChosenTab] = useState<SearchTab>();
  const tab = chosenTab ?? defaults.defaultTab;
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The header of the results is then here before a search starts, and
    // Enter shows it at once. A change of the language throws it away.
    function loadResultsPage() {
      router.prefetch("/search", { onInvalidate: loadResultsPage });
    }

    loadResultsPage();
  }, [router]);

  function changeTab(next: SearchTab) {
    // The form sends the tab along, so it has to be there first.
    flushSync(() => setChosenTab(next));
    const input = formRef.current?.querySelector<HTMLInputElement>("[name=q]");

    // With a query, a tab searches at once, as it does on the results page.
    if (input?.value.trim()) {
      input.form?.requestSubmit();
    } else if (window.matchMedia("(pointer: fine)").matches) {
      // The click itself still moves the focus to the tab.
      window.requestAnimationFrame(() => input?.focus());
    }
  }

  return (
    <div ref={formRef}>
      <SearchForm
        autocompleteScope={getAutocompleteScope(preferences.settings)}
        defaultQuery=""
        tab={tab}
        language={defaults.language}
        timeRange={defaults.timeRange}
        safeSearch={defaults.safeSearch}
        size="hero"
        focusOnLoad
        placeholder={t("searchPlaceholder")}
        onSearch={(params) => router.push(`/search?${params}`)}
      />
      <SearchTabs
        tab={tab}
        className="mt-3 justify-center"
        onTabChange={changeTab}
      />
    </div>
  );
}
