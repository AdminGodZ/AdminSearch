const TAKES_KEYS =
  "input, textarea, [role=dialog], [role=menu], [role=listbox]";

/** Whether a key without a modifier was pressed for the page as a whole. */
export function isPageShortcut(event: KeyboardEvent) {
  return !(
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    (event.target instanceof Element && event.target.closest(TAKES_KEYS))
  );
}
