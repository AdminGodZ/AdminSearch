"use client";

import { useCallback, useEffect, useReducer, useState } from "react";

import {
  AUTOCOMPLETE_DEBOUNCE_MS,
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
  SETTINGS_SYNC_EVENT,
  SETTINGS_SYNC_STORAGE_KEY,
} from "@/features/settings/lib/preferences";

function makeAutocompleteClient() {
  return createAutocompleteClient({
    maxQueryLength: AUTOCOMPLETE_MAX_QUERY_LENGTH,
    maxSuggestions: AUTOCOMPLETE_MAX_SUGGESTIONS,
    minQueryLength: AUTOCOMPLETE_MIN_QUERY_LENGTH,
  });
}

type AutocompleteState = {
  highlightedIndex: number;
  isOpen: boolean;
  suggestions: string[];
};

type AutocompleteAction =
  | { type: "clear" }
  | { type: "close" }
  | { type: "highlight"; index: number }
  | { type: "move"; direction: "next" | "previous" }
  | { type: "received"; suggestions: string[] };

const initialAutocompleteState: AutocompleteState = {
  highlightedIndex: -1,
  isOpen: false,
  suggestions: [],
};

function autocompleteReducer(
  state: AutocompleteState,
  action: AutocompleteAction,
): AutocompleteState {
  switch (action.type) {
    case "clear":
      return initialAutocompleteState;
    case "close":
      return {
        ...state,
        highlightedIndex: -1,
        isOpen: false,
      };
    case "highlight":
      return {
        ...state,
        highlightedIndex: action.index,
      };
    case "move": {
      if (state.suggestions.length === 0) {
        return state;
      }

      const highlightedIndex =
        action.direction === "next"
          ? state.highlightedIndex < state.suggestions.length - 1
            ? state.highlightedIndex + 1
            : 0
          : state.highlightedIndex > 0
            ? state.highlightedIndex - 1
            : state.suggestions.length - 1;

      return {
        ...state,
        highlightedIndex,
        isOpen: true,
      };
    }
    case "received":
      return {
        highlightedIndex: -1,
        isOpen: action.suggestions.length > 0,
        suggestions: action.suggestions,
      };
  }
}

type UseAutocompleteOptions = {
  enabled: boolean;
  query: string;
};

export function useAutocomplete({ enabled, query }: UseAutocompleteOptions) {
  const [state, dispatch] = useReducer(
    autocompleteReducer,
    initialAutocompleteState,
  );
  const normalizedQuery = normalizeAutocompleteQuery(query);
  // Scope the cache to this mounted input. Settings can change while there
  // is no input mounted to hear the sync event.
  const [autocompleteClient, setClient] = useState(makeAutocompleteClient);

  // A changed provider preference must not keep serving the old provider's
  // cached suggestions, in this tab or another one.
  useEffect(() => {
    const clearCache = () => {
      autocompleteClient.clear();
      dispatch({ type: "clear" });
      setClient(makeAutocompleteClient());
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === SETTINGS_SYNC_STORAGE_KEY) {
        clearCache();
      }
    };

    window.addEventListener(SETTINGS_SYNC_EVENT, clearCache);
    window.addEventListener("storage", handleStorage);

    return () => {
      window.removeEventListener(SETTINGS_SYNC_EVENT, clearCache);
      window.removeEventListener("storage", handleStorage);
    };
  }, [autocompleteClient]);

  useEffect(() => {
    if (
      !enabled ||
      isPrivateQuery(normalizedQuery) ||
      normalizedQuery.length < AUTOCOMPLETE_MIN_QUERY_LENGTH ||
      normalizedQuery.length > AUTOCOMPLETE_MAX_QUERY_LENGTH
    ) {
      return;
    }

    const cachedSuggestions =
      autocompleteClient.getCachedSuggestions(normalizedQuery);

    if (cachedSuggestions) {
      dispatch({ type: "received", suggestions: cachedSuggestions });
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      void autocompleteClient
        .requestSuggestions(normalizedQuery, controller.signal)
        .then((suggestions) => {
          if (!controller.signal.aborted) {
            dispatch({ type: "received", suggestions });
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            dispatch({ type: "received", suggestions: [] });
          }
        });
    }, AUTOCOMPLETE_DEBOUNCE_MS);

    return () => {
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [enabled, normalizedQuery, autocompleteClient]);

  const clearSuggestions = useCallback(() => {
    dispatch({ type: "clear" });
  }, []);
  const closeSuggestions = useCallback(() => {
    dispatch({ type: "close" });
  }, []);
  const highlightSuggestion = useCallback((index: number) => {
    dispatch({ type: "highlight", index });
  }, []);
  const moveHighlight = useCallback((direction: "next" | "previous") => {
    dispatch({ type: "move", direction });
  }, []);

  return {
    ...state,
    clearSuggestions,
    closeSuggestions,
    highlightSuggestion,
    moveHighlight,
  };
}
