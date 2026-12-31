"use client";

import { useCallback, useSyncExternalStore } from "react";

const PREFIX = "best:";
const listeners = new Set<() => void>();

function listen(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

function read(name: string) {
  try {
    const value = Number(window.localStorage.getItem(PREFIX + name));
    return value > 0 ? value : undefined;
  } catch {
    // Some browsers keep nothing in private windows.
    return;
  }
}

/** The best result in a game. It never leaves this browser. */
export function useBest(name: string, kind: "most" | "least") {
  const best = useSyncExternalStore(
    listen,
    () => read(name),
    () => undefined,
  );

  const report = useCallback(
    (result: number) => {
      const before = read(name);
      const isBetter =
        before === undefined ||
        (kind === "most" ? result > before : result < before);
      if (!isBetter || result <= 0) return;
      try {
        window.localStorage.setItem(PREFIX + name, String(result));
      } catch {
        return;
      }
      for (const listener of listeners) listener();
    },
    [kind, name],
  );

  return { best, report };
}
