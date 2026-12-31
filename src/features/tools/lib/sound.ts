let context: AudioContext | undefined;

/**
 * The one place that sound comes from. Browsers keep it silent until the
 * reader has clicked something.
 */
export function getAudio() {
  context ??= new AudioContext();
  if (context.state !== "running") void context.resume().catch(() => {});
  return context;
}

/** One stroke of a soft bell. */
function strike(
  audio: BaseAudioContext,
  samples: Float32Array,
  at: number,
  frequency: number,
) {
  const start = Math.round(at * audio.sampleRate);
  for (let index = start; index < samples.length; index += 1) {
    const time = (index - start) / audio.sampleRate;
    // The first milliseconds rise, or it would crack.
    const volume = Math.min(1, time * 400) * Math.exp(-time * 9);
    const angle = 2 * Math.PI * frequency * time;
    samples[index] +=
      volume * (0.3 * Math.sin(angle) + 0.1 * Math.sin(3 * angle));
  }
}

const ALARM_SECONDS = 1.6;
const ALARM = [
  { at: 0, frequency: 880 },
  { at: 0.16, frequency: 1108.7 },
  { at: 0.32, frequency: 1318.5 },
  { at: 0.64, frequency: 880 },
  { at: 0.8, frequency: 1108.7 },
  { at: 0.96, frequency: 1318.5 },
];
/** Nobody is there if it still rings after so many seconds. */
export const ALARM_LENGTH = 60;

/** Rings in so many seconds. The result calls it off. */
export function ringIn(seconds: number) {
  const audio = getAudio();
  const buffer = audio.createBuffer(
    1,
    Math.round(ALARM_SECONDS * audio.sampleRate),
    audio.sampleRate,
  );
  for (const { at, frequency } of ALARM)
    strike(audio, buffer.getChannelData(0), at, frequency);

  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(audio.destination);
  // Its own clock is exact, also when timers of a hidden tab are not.
  source.start(audio.currentTime + seconds);
  source.stop(audio.currentTime + seconds + ALARM_LENGTH);
  return () => {
    source.stop();
    source.disconnect();
  };
}
