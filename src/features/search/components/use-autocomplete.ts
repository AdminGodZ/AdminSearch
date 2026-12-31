"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";

import {
  type AutocompleteClient,
  createAutocompleteClient,
  normalizeAutocompleteQuery,
} from "@/features/search/lib/autocomplete-client";
import {
  AUTOCOMPLETE_MAX_QUERY_LENGTH,
  AUTOCOMPLETE_MAX_SUGGESTIONS,
  AUTOCOMPLETE_MIN_QUERY_LENGTH,
} from "@/features/search/lib/limits";
import { isPrivateQuery } from "@/features/search/lib/private-queries";
import {
  emptySuggestionList,
  suggestionListReducer,
} from "@/features/search/lib/suggestion-list";

let shared: { client: AutocompleteClient; scope: string } | undefined;

/** The home page and the results share what one of them already knows. */
function getAutocompleteClient(scope: string) {
  if (shared?.scope !== scope) {
    shared = {
      client: createAutocompleteClient({
        maxQueryLength: AUTOCOMPLETE_MAX_QUERY_LENGTH,
        maxSuggestions: AUTOCOMPLETE_MAX_SUGGESTIONS,
        minQueryLength: AUTOCOMPLETE_MIN_QUERY_LENGTH,
      }),
      scope,
    };
  }

  return shared.client;
}

type UseAutocompleteOptions = {
  scope: string | null;
  enabled: boolean;
  isFocused: boolean;
  query: string;
};

export function useAutocomplete({
  scope,
  enabled,
  isFocused,
  query,
}: UseAutocompleteOptions) {
  const [list, dispatch] = useReducer(
    suggestionListReducer,
    emptySuggestionList,
  );
  const normalizedQuery = normalizeAutocompleteQuery(query);
  // The parent already syncs preferences across tabs. In off mode there is
  // no client and no request to the application itself.
  const client = useMemo(
    () => (scope ? getAutocompleteClient(scope) : null),
    [scope],
  );
  // The text that the list still waits for. Answers arrive in any order, and
  // none may change the list once it is right.
  const awaitedRef = useRef<
    { client: AutocompleteClient; query: string } | undefined
  >(undefined);

  useEffect(() => {
    if (isFocused) {
      void client?.warmUp();
    }
  }, [client, isFocused]);

  const clearSuggestions = useCallback(() => {
    awaitedRef.current = undefined;
    dispatch({ type: "clear" });
  }, []);
  const closeSuggestions = useCallback(() => {
    dispatch({ type: "close" });
  }, []);

  // Before the browser paints, so that no list is seen next to a text that it
  // does not belong to.
  useLayoutEffect(() => {
    if (
      !enabled ||
      !client ||
      isPrivateQuery(normalizedQuery) ||
      normalizedQuery.length < AUTOCOMPLETE_MIN_QUERY_LENGTH ||
      normalizedQuery.length > AUTOCOMPLETE_MAX_QUERY_LENGTH
    ) {
      clearSuggestions();
      return;
    }

    function receive(suggestions: string[]) {
      awaitedRef.current = undefined;
      dispatch({ type: "receive", query: normalizedQuery, suggestions });
    }

    const cached = client.getCachedSuggestions(normalizedQuery);

    if (cached) {
      receive(cached);
      return;
    }

    function expect() {
      if (awaitedRef.current) {
        const { client, query } = awaitedRef.current;
        const suggestions = client.getExpectedSuggestions(query);
        dispatch({ type: "expect", query, suggestions });
      }
    }

    const awaited = { client, query: normalizedQuery };
    awaitedRef.current = awaited;
    expect();

    async function request() {
      const suggestions = await awaited.client
        .requestSuggestions(awaited.query)
        .catch(() => []);

      if (awaitedRef.current === awaited) {
        receive(suggestions);
      } else if (suggestions.length > 0) {
        // Too late for this text, but it may fit what was typed since.
        expect();
      }
    }

    const delay = client.getRequestDelay();

    if (delay === 0) {
      void request();
      return;
    }

    const timeoutId = window.setTimeout(request, delay);
    return () => window.clearTimeout(timeoutId);
  }, [clearSuggestions, client, enabled, normalizedQuery]);

  const releaseHighlight = useCallback(() => {
    dispatch({ type: "edit" });
  }, []);
  const highlightSuggestion = useCallback((index: number) => {
    dispatch({ type: "highlight", index });
  }, []);
  const moveHighlight = useCallback((direction: "next" | "previous") => {
    dispatch({ type: "move", direction });
  }, []);

  return {
    ...(client ? list : emptySuggestionList),
    clearSuggestions,
    closeSuggestions,
    highlightSuggestion,
    moveHighlight,
    releaseHighlight,
  };
}
