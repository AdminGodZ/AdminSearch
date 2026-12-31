"use client";

import { useEffect } from "react";

/** "j" and "k" move through the results, and Enter opens the current one. */
export function useResultKeys() {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const step = event.key === "j" ? 1 : event.key === "k" ? -1 : 0;

      if (
        !step ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (event.target instanceof Element &&
          event.target.closest("input, textarea, [role=dialog], [role=menu]"))
      ) {
        return;
      }

      const results = [
        ...document.querySelectorAll<HTMLElement>("[data-result]"),
      ];
      const current = results.indexOf(document.activeElement as HTMLElement);
      const next = results[current < 0 ? 0 : current + step];

      if (next) {
        event.preventDefault();
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);
}
