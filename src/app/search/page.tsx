import type { Metadata } from "next";
import { headers } from "next/headers";
import { getMessages, getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { ScopedIntlClientProvider } from "@/components/providers/scoped-intl-client-provider";
import { Footer } from "@/components/site/footer";
import { SearchPageClient } from "@/features/search/components/search-page-client";
import { SearchPageFallback } from "@/features/search/components/search-page-fallback";
import { getSearchPageState } from "@/features/search/lib/url-state";
import { loadInitialSearch } from "@/features/search/server/initial-search";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import {
  pickClientMessages,
  ROUTE_CLIENT_MESSAGE_NAMESPACES,
} from "@/i18n/client-messages";

export const dynamic = "force-dynamic";

type SearchPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function toUrlSearchParams(
  values: Record<string, string | string[] | undefined>,
) {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        params.append(key, item);
      }
    } else if (value !== undefined) {
      params.set(key, value);
    }
  }

  return params;
}

export async function generateMetadata({
  searchParams,
}: SearchPageProps): Promise<Metadata> {
  const [t, values, preferences] = await Promise.all([
    getTranslations("Metadata"),
    searchParams,
    getPersistedPreferences(),
  ]);
  const { currentQuery } = getSearchPageState(
    toUrlSearchParams(values),
    preferences,
  );

  // This title arrives after the client component set its own, so both have
  // to agree on the query.
  return {
    title:
      preferences.settings.queryInTitle && currentQuery
        ? { absolute: `AdminSearch - ${currentQuery}` }
        : t("searchTitle"),
  };
}

async function SearchPageContent({ searchParams }: SearchPageProps) {
  const [resolvedSearchParams, requestHeaders, messages, preferences] =
    await Promise.all([
      searchParams,
      headers(),
      getMessages(),
      getPersistedPreferences(),
    ]);
  const { currentQuery, requestedPage, queryStringWithoutPage, requestKey } =
    getSearchPageState(toUrlSearchParams(resolvedSearchParams), preferences);
  const initialSearchPromise = currentQuery
    ? loadInitialSearch({
        queryStringWithoutPage,
        requestedPage,
        requestHeaders,
        preferences,
        requestKey,
      })
    : undefined;

  return (
    <ScopedIntlClientProvider
      messages={pickClientMessages(
        messages,
        ROUTE_CLIENT_MESSAGE_NAMESPACES.search,
      )}
    >
      <Suspense fallback={<SearchPageFallback />}>
        <SearchPageClient
          initialPreferences={preferences}
          initialSearchPromise={initialSearchPromise}
        />
      </Suspense>
    </ScopedIntlClientProvider>
  );
}

export default function SearchPage({ searchParams }: SearchPageProps) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Suspense fallback={<SearchPageFallback />}>
        <SearchPageContent searchParams={searchParams} />
      </Suspense>
      <Footer />
    </div>
  );
}
