import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";

import {
  AUTOCOMPLETE_MAX_QUERY_LENGTH,
  AUTOCOMPLETE_MAX_SUGGESTIONS,
  AUTOCOMPLETE_MIN_QUERY_LENGTH,
} from "@/features/search/lib/limits";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import { getClientIp } from "@/server/client-ip";
import { getSearxngBaseUrl, readIntegerEnv } from "@/server/env";
import { checkRateLimit, createRateLimitHeaders } from "@/server/rate-limit";
import {
  createClientClosedResponse,
  fetchUpstream,
} from "@/server/upstream-fetch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const REQUEST_TIMEOUT_MS = 5_000;

function emptySuggestions(headers: HeadersInit) {
  return NextResponse.json({ suggestions: [] }, { headers });
}

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  const rateLimit = await checkRateLimit(
    `autocomplete:${getClientIp(request)}`,
    {
      windowMs: readIntegerEnv("AUTOCOMPLETE_RATE_LIMIT_WINDOW_MS", 60_000),
      maxRequests: readIntegerEnv("AUTOCOMPLETE_RATE_LIMIT_MAX", 600),
    },
  );
  const rateLimitHeaders = createRateLimitHeaders(rateLimit);

  if (!rateLimit.allowed) {
    const t = await getTranslations("ApiErrors");

    return NextResponse.json(
      { message: t("tooManyAutocompleteRequests") },
      {
        status: 429,
        headers: rateLimitHeaders,
      },
    );
  }

  if (request.signal.aborted) {
    return createClientClosedResponse(rateLimitHeaders);
  }

  if (
    query.length < AUTOCOMPLETE_MIN_QUERY_LENGTH ||
    query.length > AUTOCOMPLETE_MAX_QUERY_LENGTH
  ) {
    return emptySuggestions(rateLimitHeaders);
  }

  const preferences = await getPersistedPreferences();

  if (request.signal.aborted) {
    return createClientClosedResponse(rateLimitHeaders);
  }

  const upstreamUrl = new URL("/autocompleter", getSearxngBaseUrl());
  upstreamUrl.searchParams.set("q", query);
  upstreamUrl.searchParams.set(
    "autocomplete",
    preferences.settings.autocomplete,
  );

  let payload: unknown;

  try {
    const response = await fetchUpstream(
      upstreamUrl,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          "x-real-ip": "127.0.0.1",
        },
        cache: "no-store",
      },
      {
        requestSignal: request.signal,
        timeoutMs: REQUEST_TIMEOUT_MS,
      },
    );

    if (!response.ok) {
      return emptySuggestions(rateLimitHeaders);
    }

    payload = await response.json();
  } catch {
    if (request.signal.aborted) {
      return createClientClosedResponse(rateLimitHeaders);
    }

    return emptySuggestions(rateLimitHeaders);
  }

  if (!Array.isArray(payload) || !Array.isArray(payload[1])) {
    return emptySuggestions(rateLimitHeaders);
  }

  const suggestions = payload[1]
    .filter(
      (value): value is string =>
        typeof value === "string" && value.trim() !== "",
    )
    .slice(0, AUTOCOMPLETE_MAX_SUGGESTIONS);

  return NextResponse.json({ suggestions }, { headers: rateLimitHeaders });
}
