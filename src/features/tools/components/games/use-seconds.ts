"use client";

import { useEffect, useState } from "react";

/** Full seconds that something has been running. */
export function useSeconds(isRunning: boolean) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!isRunning) return;
    const interval = window.setInterval(() => {
      // Nobody plays while the page is hidden.
      if (!document.hidden) setSeconds((before) => before + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isRunning]);

  return { seconds, resetSeconds: () => setSeconds(0) };
}
