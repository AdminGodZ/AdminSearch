"use client";

import { useEffect } from "react";

/** Keeps the screen on, as a phone stops the page when it goes dark. */
export function useWakeLock(isOn: boolean) {
  useEffect(() => {
    if (!isOn || !navigator.wakeLock) return;

    let isOver = false;
    let lock: WakeLockSentinel | undefined;
    const request = async () => {
      if (document.hidden) return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (isOver) await lock.release();
      } catch {
        // The battery is low, or the browser does not want to.
      }
    };

    void request();
    // Leaving the tab ends it.
    document.addEventListener("visibilitychange", request);
    return () => {
      isOver = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release().catch(() => {});
    };
  }, [isOn]);
}
