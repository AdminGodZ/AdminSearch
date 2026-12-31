"use client";

import { useTheme } from "next-themes";
import { useCallback } from "react";
// The native View Transition callback needs the new theme committed before its snapshot.
// react-doctor-disable-next-line no-flush-sync
import { flushSync } from "react-dom";

let holds = 0;

/**
 * Buttons and fields fade when their color changes. During a change of theme
 * that would make them lag behind the page, so it is off until released.
 */
function holdColorFades() {
  const root = document.documentElement;
  holds += 1;
  root.dataset.themeChange = "";

  return () => {
    holds -= 1;

    if (holds === 0) {
      delete root.dataset.themeChange;
    }
  };
}

export function useThemeTransition() {
  const { resolvedTheme, setTheme, theme } = useTheme();

  const setThemeWithTransition = useCallback(
    (nextTheme: string) => {
      const release = holdColorFades();

      if (
        !document.startViewTransition ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        setTheme(nextTheme);
        // The second frame starts after the first one was drawn.
        requestAnimationFrame(() => requestAnimationFrame(release));
        return;
      }

      const transition = document.startViewTransition(() => {
        flushSync(() => {
          setTheme(nextTheme);
        });
      });

      // A skipped transition rejects these promises; the theme still applies.
      transition.ready.catch(() => undefined);
      transition.updateCallbackDone.catch(() => undefined);
      transition.finished.catch(() => undefined).then(release);
    },
    [setTheme],
  );

  return {
    resolvedTheme,
    setTheme: setThemeWithTransition,
    theme,
  };
}
