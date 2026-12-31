/** Rows in the address bar that pages from the history don't push out. */
const SAFE_ROWS = 5;

/**
 * Suggestions as browsers expect them in the address bar. The input has to come
 * back exactly as it was typed.
 *
 * Chromium shows no more than three of them unless they have a score. The typed
 * text itself has 1300 and stays first. Pages from the history have up to 1400,
 * and most of them less than the first suggestions but more than the last ones,
 * which have what Google gives its own.
 */
export function createBrowserSuggestions(input: string, suggestions: string[]) {
  return [
    input,
    suggestions,
    [],
    [],
    {
      "google:suggestrelevance": suggestions.map(
        (_, index) => (index < SAFE_ROWS ? 1250 : 610) - index,
      ),
    },
  ];
}
