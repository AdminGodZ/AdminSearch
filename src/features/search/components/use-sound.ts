"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

type SoundState = "idle" | "loading" | "playing" | "failed";
type Playback = { source: string; state: Exclude<SoundState, "idle"> };

/** All sounds share one player, so that only one of them is heard. */
let player: HTMLAudioElement | undefined;
let playback: Playback | undefined;
const listeners = new Set<() => void>();

function report(next: Playback | undefined) {
  playback = next;
  for (const listener of listeners) listener();
}

function getPlayer() {
  if (player) return player;

  player = new Audio();
  player.addEventListener("playing", () => {
    if (playback) report({ ...playback, state: "playing" });
  });
  player.addEventListener("ended", () => report(undefined));
  return player;
}

/** Plays a sound from the start, at half the speed for example. */
export function playSound(source: string, speed = 1) {
  const audio = getPlayer();
  audio.src = source;
  audio.defaultPlaybackRate = speed;
  audio.playbackRate = speed;
  report({ source, state: "loading" });
  audio.play().catch((error: Error) => {
    // Another sound was wanted before this one had started.
    if (error.name === "AbortError" || playback?.source !== source) return;
    report({ source, state: "failed" });
  });
}

/** Stops this sound, unless another one plays by now. */
export function stopSound(source: string) {
  if (playback?.source !== source) return;
  player?.pause();
  report(undefined);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How a sound is doing. It ends when whatever shows it goes away. */
export function useSound(source: string): SoundState {
  const state = useSyncExternalStore(
    subscribe,
    () => (playback?.source === source ? playback.state : "idle"),
    () => "idle" as const,
  );
  useEffect(() => () => stopSound(source), [source]);
  return state;
}

/** Which of these parts of a playing sound is heard, or -1. */
export function useSoundPart(
  parts: { start: number; end: number }[],
  isPlaying: boolean,
) {
  const [current, setCurrent] = useState(-1);

  useEffect(() => {
    if (!isPlaying) return;

    let frame = 0;
    const look = () => {
      const time = (player?.currentTime ?? 0) * 1000;
      setCurrent(
        parts.findIndex(({ end, start }) => time >= start && time < end),
      );
      frame = requestAnimationFrame(look);
    };
    look();
    return () => {
      cancelAnimationFrame(frame);
      setCurrent(-1);
    };
  }, [isPlaying, parts]);

  return current;
}
