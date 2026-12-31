import {
  findAiAnswer,
  streamAiAnswer,
} from "@/features/search/server/ai-answer";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import { getClientIpFromHeaders } from "@/server/client-ip";
import { checkRateLimit, createRateLimitHeaders } from "@/server/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Follows an AI answer that a search has started, until it is complete. */
export async function GET(request: Request) {
  const rateLimit = await checkRateLimit(
    `answer:${getClientIpFromHeaders(request.headers)}`,
  );
  const headers = {
    ...createRateLimitHeaders(rateLimit),
    // Compressing it would hold back what is to be shown at once.
    "cache-control": "private, no-store, no-transform",
  };

  if (!rateLimit.allowed) {
    return new Response(null, { status: 429, headers });
  }

  const answer = findAiAnswer(new URL(request.url).searchParams.get("id"));

  if (!answer) return new Response(null, { status: 404, headers });

  const { settings } = await getPersistedPreferences();

  return new Response(streamAiAnswer(answer, settings.trackerCleaner), {
    headers: {
      ...headers,
      "content-type": "application/x-ndjson; charset=utf-8",
      "x-accel-buffering": "no",
    },
  });
}
