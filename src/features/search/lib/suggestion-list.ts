import { normalizeAutocompleteQuery } from "./autocomplete-client.ts";

type Suggestions = {
  /** The text that the suggestions are for. */
  query: string;
  suggestions: string[];
};

export type SuggestionList = Suggestions & {
  /** Closed by hand, so no late answer opens it again. */
  isDismissed: boolean;
  isOpen: boolean;
  /** The highlight was moved by keyboard, so the field shows its text. */
  isPreviewing: boolean;
  highlightedIndex: number;
  /** An answer that came while a row was being chosen. */
  next?: Suggestions;
};

export type SuggestionListAction =
  | { type: "clear" }
  | { type: "close" }
  | { type: "edit" }
  | ({ type: "expect" } & Suggestions)
  | { type: "highlight"; index: number }
  | { type: "move"; direction: "next" | "previous" }
  | ({ type: "receive" } & Suggestions);

export const emptySuggestionList: SuggestionList = {
  highlightedIndex: -1,
  isDismissed: false,
  isOpen: false,
  isPreviewing: false,
  query: "",
  suggestions: [],
};

/**
 * What to show for a text until its own answer is there: what is already
 * known to fit, then the rows on the screen, so that the list keeps its
 * height and does not flicker with every key.
 */
function bridgeSuggestions(
  query: string,
  expected: string[],
  shown: Suggestions,
) {
  const key = normalizeAutocompleteQuery(query).toLowerCase();
  const shownKey = normalizeAutocompleteQuery(shown.query).toLowerCase();
  const isRelated = key.startsWith(shownKey) || shownKey.startsWith(key);
  const rows = isRelated ? shown.suggestions : [];
  const fits = (row: string) => row.toLowerCase().startsWith(key);

  return [...new Set([...expected, ...rows.filter(fits), ...rows])]
    .filter((row) => row.toLowerCase() !== key)
    .slice(0, Math.max(expected.length, rows.length));
}

function show(
  list: SuggestionList,
  { query, suggestions }: Suggestions,
): SuggestionList {
  return {
    ...list,
    isOpen: suggestions.length > 0 && !list.isDismissed,
    next: undefined,
    query,
    suggestions,
  };
}

/** Rows never move while one of them is being chosen, only afterwards. */
function highlight(
  list: SuggestionList,
  highlightedIndex: number,
  isPreviewing: boolean,
): SuggestionList {
  const highlighted = { ...list, highlightedIndex, isPreviewing };
  return highlightedIndex < 0 && list.next
    ? show(highlighted, list.next)
    : highlighted;
}

export function suggestionListReducer(
  list: SuggestionList,
  action: SuggestionListAction,
): SuggestionList {
  switch (action.type) {
    case "clear":
      return emptySuggestionList;
    case "close":
      return {
        ...highlight(list, -1, false),
        isDismissed: true,
        isOpen: false,
      };
    case "edit":
      return {
        ...list,
        highlightedIndex: -1,
        isDismissed: false,
        isPreviewing: false,
        next: undefined,
      };
    case "expect":
      return list.highlightedIndex >= 0
        ? list
        : show(list, {
            query: action.query,
            suggestions: bridgeSuggestions(
              action.query,
              action.suggestions,
              list,
            ),
          });
    case "highlight":
      return action.index === list.highlightedIndex
        ? list
        : highlight(list, action.index, false);
    case "move": {
      if (list.suggestions.length === 0) {
        return list;
      }

      // One step past either end returns to the text as it was typed.
      const stops = list.suggestions.length + 1;
      const step = action.direction === "next" ? 1 : -1;
      const index = ((list.highlightedIndex + 1 + step + stops) % stops) - 1;

      return {
        ...highlight({ ...list, isDismissed: false }, index, index >= 0),
        isOpen: true,
      };
    }
    case "receive": {
      const { query, suggestions } = action;
      return list.highlightedIndex >= 0
        ? { ...list, next: { query, suggestions } }
        : show(list, { query, suggestions });
    }
  }
}
