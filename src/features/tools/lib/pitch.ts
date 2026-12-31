/** Quieter than that is only the noise of the room. */
const QUIET = 0.008;
/** The lowest string of a bass with five of them has 31 Hz. */
const LOWEST = 30;
const HIGHEST = 1500;
/** How little a wave may differ from itself one period later. */
const THRESHOLD = 0.15;

/**
 * The pitch of a sound in Hz with the YIN method: the shortest time after
 * which the wave repeats itself.
 */
export function findPitch(samples: Float32Array, sampleRate: number) {
  const loudness = Math.sqrt(
    samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length,
  );
  if (loudness < QUIET) return;

  const maxShift = Math.min(
    Math.floor(sampleRate / LOWEST),
    Math.floor(samples.length / 2),
  );
  const length = samples.length - maxShift;
  /** The difference for each shift, compared to that of all shorter ones. */
  const differences = new Float32Array(maxShift + 1).fill(1);
  let sum = 0;
  for (let shift = 1; shift <= maxShift; shift += 1) {
    let difference = 0;
    for (let index = 0; index < length; index += 1) {
      const step = samples[index] - samples[index + shift];
      difference += step * step;
    }
    sum += difference;
    differences[shift] = sum && (difference * shift) / sum;
  }

  let period = Math.max(2, Math.floor(sampleRate / HIGHEST));
  while (period < maxShift && differences[period] >= THRESHOLD) period += 1;
  if (period >= maxShift) return;
  while (period < maxShift && differences[period + 1] < differences[period])
    period += 1;

  // The real period is between two samples: the lowest point of a parabola.
  const before = differences[period - 1];
  const after = differences[period + 1] ?? before;
  const bend = before + after - 2 * differences[period];
  return sampleRate / (period + (bend ? (before - after) / (2 * bend) : 0));
}

const CONCERT_PITCH = 440;
/** The number of the A with 440 Hz. Each half tone is one more. */
const CONCERT_NOTE = 69;

export function frequencyOf(note: number) {
  return CONCERT_PITCH * 2 ** ((note - CONCERT_NOTE) / 12);
}

/** The closest note, and how far off it is in hundredths of a half tone. */
export function noteAt(frequency: number) {
  const exact = CONCERT_NOTE + 12 * Math.log2(frequency / CONCERT_PITCH);
  const note = Math.round(exact);
  return { note, cents: Math.round((exact - note) * 100) };
}

/** The strings of each instrument in the usual tuning. */
export const INSTRUMENTS = {
  guitar: [40, 45, 50, 55, 59, 64],
  bass: [28, 33, 38, 43],
  ukulele: [67, 60, 64, 69],
  violin: [55, 62, 69, 76],
} as const;

export type Instrument = keyof typeof INSTRUMENTS;
