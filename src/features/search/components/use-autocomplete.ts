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
  bridgeSuggestions,
  createAutocompleteClient,
  normalizeAutocompleteQuery,
} from "@/features/search/lib/autocomplete-client";
import {
  AUTOCOMPLETE_MAX_QUERY_LENGTH,
  AUTOCOMPLETE_MAX_SUGGESTIONS,
  AUTOCOMPLETE_MIN_QUERY_LENGTH,
} from "@/features/search/lib/limits";
import { isPrivateQuery } from "@/features/search/lib/private-queries";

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

type AutocompleteState = {
  highlightedIndex: number;
  /** The highlight was moved by keyboard, so the field shows its text. */
  isPreviewing: boolean;
  isOpen: boolean;
  /** The text that the suggestions are for. */
  query: string;
  suggestions: string[];
};

type AutocompleteAction =
  | { type: "clear" }
  | { type: "close" }
  | { type: "highlight"; index: number }
  | { type: "edit" }
  | { type: "expect"; query: string; expected: string[] }
  | { type: "move"; direction: "next" | "previous" }
  | { type: "receive"; query: string; suggestions: string[] };

const initialAutocompleteState: AutocompleteState = {
  highlightedIndex: -1,
  isPreviewing: false,
  isOpen: false,
  query: "",
  suggestions: [],
};

/** Rows never move while one of them is being chosen. */
function showSuggestions(
  state: AutocompleteState,
  query: string,
  suggestions: string[],
): AutocompleteState {
  return state.highlightedIndex >= 0
    ? state
    : { ...state, isOpen: suggestions.length > 0, query, suggestions };
}

function autocompleteReducer(
  state: AutocompleteState,
  action: AutocompleteAction,
): AutocompleteState {
  switch (action.type) {
    case "clear":
      return initialAutocompleteState;
    case "edit":
      return { ...state, highlightedIndex: -1, isPreviewing: false };
    case "expect":
      return showSuggestions(
        state,
        action.query,
        bridgeSuggestions(action.query, action.expected, state),
      );
    case "close":
      return {
        ...state,
        highlightedIndex: -1,
        isPreviewing: false,
        isOpen: false,
      };
    case "highlight":
      return action.index === state.highlightedIndex
        ? state
        : { ...state, highlightedIndex: action.index, isPreviewing: false };
    case "move": {
      if (state.suggestions.length === 0) {
        return state;
      }

      // One step past either end returns to the text as it was typed.
      const stops = state.suggestions.length + 1;
      const step = action.direction === "next" ? 1 : -1;
      const highlightedIndex =
        ((state.highlightedIndex + 1 + step + stops) % stops) - 1;

      return {
        ...state,
        highlightedIndex,
        isPreviewing: highlightedIndex >= 0,
        isOpen: true,
      };
    }
    case "receive":
      return showSuggestions(state, action.query, action.suggestions);
  }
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
  const [state, dispatch] = useReducer(
    autocompleteReducer,
    initialAutocompleteState,
  );
  const normalizedQuery = normalizeAutocompleteQuery(query);
  // The parent already syncs preferences across tabs. In off mode there is
  // no client and no request to the application itself.
  const client = useMemo(
    () => (scope ? getAutocompleteClient(scope) : null),
    [scope],
  );
  // The text that the list still waits for. Answers arrive in any order, and
  // none may change the list once it is right, or open it again.
  const awaitedRef = useRef<
    { client: AutocompleteClient; query: string } | undefined
  >(undefined);

  useEffect(() => {
    if (isFocused) {
      client?.warmUp();
    }
  }, [client, isFocused]);

  const clearSuggestions = useCallback(() => {
    awaitedRef.current = undefined;
    dispatch({ type: "clear" });
  }, []);
  const closeSuggestions = useCallback(() => {
    awaitedRef.current = undefined;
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
        const expected = client.getExpectedSuggestions(query);
        dispatch({ type: "expect", query, expected });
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
    ...(client ? state : initialAutocompleteState),
    clearSuggestions,
    closeSuggestions,
    highlightSuggestion,
    moveHighlight,
    releaseHighlight,
  };
}
