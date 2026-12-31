"use client";

import { useEffect } from "react";

/**
 * Marks the page while a pointer is in use. Browsers also report keyboard
 * focus when a menu opened with the mouse hands the focus back.
 */
export function InputModality() {
  useEffect(() => {
    const root = document.documentElement;

    function handlePointerDown() {
      root.dataset.pointer = "";
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        delete root.dataset.pointer;
      }
    }

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      delete root.dataset.pointer;
    };
  }, []);

  return null;
}
