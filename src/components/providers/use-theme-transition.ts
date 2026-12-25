"use client";

import { useTheme } from "next-themes";
import { useCallback } from "react";
// The native View Transition callback needs the new theme committed before its snapshot.
// react-doctor-disable-next-line no-flush-sync
import { flushSync } from "react-dom";

export function useThemeTransition() {
  const { resolvedTheme, setTheme, theme } = useTheme();

  const setThemeWithTransition = useCallback(
    (nextTheme: string) => {
      if (
        !document.startViewTransition ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        setTheme(nextTheme);
        return;
      }

      const transition = document.startViewTransition(() => {
        flushSync(() => {
          setTheme(nextTheme);
        });
      });

      // A skipped transition rejects these promises; the theme still applies.
      for (const promise of [
        transition.ready,
        transition.updateCallbackDone,
        transition.finished,
      ]) {
        promise.catch(() => undefined);
      }
    },
    [setTheme],
  );

  return {
    resolvedTheme,
    setTheme: setThemeWithTransition,
    theme,
  };
}
