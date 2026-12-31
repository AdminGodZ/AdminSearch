"use client";

import { useEffect } from "react";

import { ALARM_LENGTH, getAudio, ringIn } from "@/features/tools/lib/sound";

/** Rings at a moment, also if the tab is hidden by then. */
export function useAlarm(at: number | undefined, isOn: boolean) {
  useEffect(() => {
    if (at === undefined || !isOn) return;

    const audio = getAudio();
    let cancel: (() => void) | undefined;
    const schedule = () => {
      cancel?.();
      const seconds = (at - Date.now()) / 1000;
      cancel =
        audio.state === "running" && seconds > -ALARM_LENGTH
          ? ringIn(Math.max(seconds, 0))
          : undefined;
    };
    const wake = () => void getAudio();

    schedule();
    // The clock of the sound stands still until the first click, and while
    // the computer sleeps.
    audio.addEventListener("statechange", schedule);
    document.addEventListener("visibilitychange", schedule);
    document.addEventListener("pointerdown", wake);
    document.addEventListener("keydown", wake);

    return () => {
      cancel?.();
      audio.removeEventListener("statechange", schedule);
      document.removeEventListener("visibilitychange", schedule);
      document.removeEventListener("pointerdown", wake);
      document.removeEventListener("keydown", wake);
    };
  }, [at, isOn]);
}
