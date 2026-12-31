import type { Metadata } from "next";
import { headers } from "next/headers";
import { getMessages, getTranslations } from "next-intl/server";

import { ScopedIntlClientProvider } from "@/components/providers/scoped-intl-client-provider";
import { Footer } from "@/components/site/footer";
import { SearchPageClient } from "@/features/search/components/search-page-client";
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

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const [resolvedSearchParams, requestHeaders, messages, preferences] =
    await Promise.all([
      searchParams,
      headers(),
      getMessages(),
      getPersistedPreferences(),
    ]);
  const { currentQuery, requestedPage, queryStringWithoutPage, requestKey } =
    getSearchPageState(toUrlSearchParams(resolvedSearchParams), preferences);
  // Not awaited: the header shows up at once, and the search field can move
  // into it from the home page while the engines are still answering.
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
    <div className="flex min-h-dvh flex-col">
      <ScopedIntlClientProvider
        messages={pickClientMessages(
          messages,
          ROUTE_CLIENT_MESSAGE_NAMESPACES.search,
        )}
      >
        <SearchPageClient
          initialPreferences={preferences}
          initialSearchPromise={initialSearchPromise}
        />
      </ScopedIntlClientProvider>
      <Footer />
    </div>
  );
}
