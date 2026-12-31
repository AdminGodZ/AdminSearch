/** The slowest and fastest tempo of a mechanical metronome, and a bit more. */
export const MIN_BPM = 30;
export const MAX_BPM = 240;

export function clampBpm(bpm: number) {
  return Math.min(Math.max(Math.round(bpm), MIN_BPM), MAX_BPM);
}

const TEMPOS = [
  { below: 60, name: "Largo" },
  { below: 66, name: "Larghetto" },
  { below: 76, name: "Adagio" },
  { below: 108, name: "Andante" },
  { below: 120, name: "Moderato" },
  { below: 156, name: "Allegro" },
  { below: 176, name: "Vivace" },
  { below: 200, name: "Presto" },
];

/** What musicians call it, in every language. */
export function tempoName(bpm: number) {
  return TEMPOS.find(({ below }) => bpm < below)?.name ?? "Prestissimo";
}

/** A longer break starts the tapping over. */
const TAP_BREAK_MS = 2000;
const MAX_TAPS = 8;

/** Adds a tap to the last ones, and says how fast they were. */
export function tap(taps: number[], now: number) {
  const recent = now - (taps.at(-1) ?? now) > TAP_BREAK_MS ? [] : taps;
  const next = [...recent, now].slice(-MAX_TAPS);
  return {
    taps: next,
    bpm:
      next.length > 1
        ? clampBpm((60_000 * (next.length - 1)) / (now - next[0]))
        : undefined,
  };
}

/** Seconds to breathe in, hold, breathe out and hold again. */
export const BREATHING = {
  calm: [4, 0, 6, 0],
  box: [4, 4, 4, 4],
  sleep: [4, 7, 8, 0],
} as const;

export type BreathingPattern = keyof typeof BREATHING;

const PHASES = ["in", "hold", "out", "hold"] as const;

/** What to do so many seconds after the start. */
export function breathAt(pattern: BreathingPattern, seconds: number) {
  const lengths = BREATHING[pattern];
  const total = lengths.reduce<number>((sum, length) => sum + length, 0);
  let left = seconds % total;
  let index = 0;
  while (left >= lengths[index]) {
    left -= lengths[index];
    index += 1;
  }
  return {
    phase: PHASES[index],
    /** Whether the lungs are full at the end of it. */
    isFull: index < 2,
    length: lengths[index],
    left: lengths[index] - left,
  };
}

/** Whole breaths only: the shortest time from so many minutes on. */
export function breathingSeconds(pattern: BreathingPattern, minutes: number) {
  const total = BREATHING[pattern].reduce<number>((sum, part) => sum + part, 0);
  return Math.ceil((minutes * 60) / total) * total;
}
