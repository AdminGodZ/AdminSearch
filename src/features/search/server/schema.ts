import { z } from "zod";

import {
  LANGUAGE_TAG,
  SEARCH_CURSOR_MAX_LENGTH,
  SEARCH_MAX_PAGE,
  SEARCH_QUERY_MAX_LENGTH,
} from "@/features/search/lib/limits";
import type { SearchRequest } from "@/features/search/types";

const positiveInteger = z
  .number()
  .int()
  .positive("page must be a positive integer")
  .max(SEARCH_MAX_PAGE, `page must be at most ${SEARCH_MAX_PAGE}`);

const searchRequestSchema = z.object({
  cursor: z.string().max(SEARCH_CURSOR_MAX_LENGTH).optional(),
  q: z
    .string()
    .trim()
    .min(1, "q is required")
    .max(
      SEARCH_QUERY_MAX_LENGTH,
      `q must be at most ${SEARCH_QUERY_MAX_LENGTH} characters`,
    ),
  tab: z.preprocess(
    (value) => value || "all",
    z.enum(["all", "images", "videos", "news"]),
  ),
  page: z.preprocess((value) => (value ? Number(value) : 1), positiveInteger),
  language: z.preprocess((value) => {
    if (typeof value !== "string") {
      return undefined;
    }

    const trimmed = value.trim();
    return trimmed === "" || trimmed === "auto" ? undefined : trimmed;
  }, z.string().regex(LANGUAGE_TAG).optional()),
  timeRange: z.preprocess((value) => {
    if (typeof value !== "string") {
      return undefined;
    }

    return value === "" || value === "any" ? undefined : value;
  }, z.enum(["day", "month", "year"]).optional()),
  safeSearch: z.preprocess(
    (value) => Number(value ?? 0),
    z.union([z.literal(0), z.literal(1), z.literal(2)]),
  ),
});

export function parseSearchRequest(
  searchParams: URLSearchParams,
): SearchRequest {
  // Match URLSearchParams.get in the UI when a key is repeated.
  return searchRequestSchema.parse(
    Object.fromEntries(
      Object.keys(searchRequestSchema.shape).map((key) => [
        key,
        searchParams.get(key) ?? undefined,
      ]),
    ),
  );
}
