import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";

import {
  AUTOCOMPLETE_MAX_QUERY_LENGTH,
  AUTOCOMPLETE_MAX_SUGGESTIONS,
  AUTOCOMPLETE_MIN_QUERY_LENGTH,
} from "@/features/search/lib/limits";
import { isPrivateQuery } from "@/features/search/lib/private-queries";
import {
  isAutocompleteProvider,
  resolveAutocompleteLocale,
} from "@/features/search/server/autocomplete-providers";
import { getAutocompleteService } from "@/features/search/server/autocomplete-service";
import { createBrowserSuggestions } from "@/features/search/server/browser-suggestions";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import { getClientIp } from "@/server/client-ip";
import { warmUpBrowserLane } from "@/server/engines/browser";
import { readIntegerEnv } from "@/server/env";
import { checkRateLimit, createRateLimitHeaders } from "@/server/rate-limit";
import { createClientClosedResponse } from "@/server/upstream-fetch";
import { resolveVisitor } from "@/server/visitor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const input = searchParams.get("q") ?? "";
  const query = input.trim();
  const rateLimit = await checkRateLimit(
    `autocomplete:${getClientIp(request)}`,
    {
      windowMs: readIntegerEnv("AUTOCOMPLETE_RATE_LIMIT_WINDOW_MS", 60_000),
      maxRequests: readIntegerEnv("AUTOCOMPLETE_RATE_LIMIT_MAX", 600),
    },
  );
  const headers = new Headers(createRateLimitHeaders(rateLimit));
  // Suggestions depend on the visitor's provider preference cookie.
  headers.set("cache-control", "private, no-store");

  if (!rateLimit.allowed) {
    const t = await getTranslations("ApiErrors");

    return NextResponse.json(
      { message: t("tooManyAutocompleteRequests") },
      { status: 429, headers },
    );
  }

  function suggestionsResponse(suggestions: string[]) {
    // The address bar of a browser, see /opensearch.xml.
    if (searchParams.get("format") === "opensearch") {
      headers.set("content-type", "application/x-suggestions+json");
      return NextResponse.json(createBrowserSuggestions(input, suggestions), {
        headers,
      });
    }

    return NextResponse.json(
      { suggestions: suggestions.slice(0, AUTOCOMPLETE_MAX_SUGGESTIONS) },
      { headers },
    );
  }

  if (request.signal.aborted) {
    return createClientClosedResponse(headers);
  }

  if (
    isPrivateQuery(query) ||
    query.length < AUTOCOMPLETE_MIN_QUERY_LENGTH ||
    query.length > AUTOCOMPLETE_MAX_QUERY_LENGTH
  ) {
    return suggestionsResponse([]);
  }

  const { engines, settings } = await getPersistedPreferences();

  // A search is probably on its way, and Google's browser takes a moment.
  if (engines.general.has("google")) warmUpBrowserLane();

  // Only the provider the visitor selected is ever queried; an unknown value
  // yields no suggestions instead of a fallback provider.
  if (!isAutocompleteProvider(settings.autocomplete)) {
    return suggestionsResponse([]);
  }

  try {
    const suggestions = await getAutocompleteService().getSuggestions({
      locale: resolveAutocompleteLocale(settings.locale),
      provider: settings.autocomplete,
      query,
      signal: request.signal,
      visitor: resolveVisitor(settings.locale, request.headers),
    });

    return suggestionsResponse(suggestions);
  } catch {
    // The service only rejects when the client went away.
    return createClientClosedResponse(headers);
  }
}
