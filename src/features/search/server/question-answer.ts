import "server-only";

import { hasAnswer, toQuestionAnswer } from "@/features/search/lib/questions";
import { getSearchPageState } from "@/features/search/lib/url-state";
import { executeSearch } from "@/features/search/server/search-service";
import type { PersistedPreferences } from "@/features/settings/lib/preferences";

type AnswerOptions = Omit<
  Parameters<typeof executeSearch>[0],
  "preferences" | "searchParams"
> & {
  preferences: PersistedPreferences;
  searchParams: URLSearchParams;
};

/** A question is one for the search engines, never a command. */
const NO_COMMANDS = {
  calculator: false,
  hashSearch: false,
  selfInfo: false,
  timeZone: false,
  torCheck: false,
  unitConverter: false,
};

/**
 * Finds out what there is to say about a question that Google suggested. It
 * writes the answer itself, so it is asked alone. Only if that comes to
 * nothing, the other engines have to find a page about it.
 */
export async function answerQuestion({
  preferences,
  searchParams,
  ...options
}: AnswerOptions) {
  const { engines, settings } = preferences;
  const params = new URLSearchParams(
    getSearchPageState(searchParams, preferences).queryStringWithoutPage,
  );
  params.delete("tab");
  params.delete("timeRange");

  const search = (general: Iterable<string>) =>
    executeSearch({
      ...options,
      searchParams: params,
      preferences: {
        settings: { ...settings, ...NO_COMMANDS },
        engines: { ...engines, general: new Set(general) },
      },
    });
  const others = [...engines.general].filter((id) => id !== "google");
  let response = await search(["google"]);

  // Also when Google failed, but not when nothing may be asked any more.
  if (
    others.length &&
    (response.ok
      ? !hasAnswer(toQuestionAnswer(response.payload))
      : response.status >= 500)
  ) {
    response = await search(others);
  }

  return response.ok
    ? { ...response, payload: toQuestionAnswer(response.payload) }
    : response;
}
