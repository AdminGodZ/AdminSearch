/** Games listen to the whole page, but not while somebody writes a search. */
export function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    target.closest("input, textarea, [contenteditable]") !== null
  );
}
