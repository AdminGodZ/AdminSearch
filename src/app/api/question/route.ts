import { answerQuestion } from "@/features/search/server/question-answer";
import {
  createSearchJsonResponse,
  createSearchTiming,
} from "@/features/search/server/search-timing";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import { createClientClosedResponse } from "@/server/upstream-fetch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Answers one of the questions that others ask about a search. */
export async function GET(request: Request) {
  const timing = createSearchTiming();

  try {
    const { headers, payload, status } = await answerQuestion({
      searchParams: new URL(request.url).searchParams,
      requestHeaders: request.headers,
      preferences: await getPersistedPreferences(),
      signal: request.signal,
      timing,
    });

    return createSearchJsonResponse({ headers, payload, status, timing });
  } catch (error) {
    if (request.signal.aborted) return createClientClosedResponse();

    throw error;
  }
}
