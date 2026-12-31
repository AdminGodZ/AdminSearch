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

/** The click of a metronome at a time of the audio clock. */
export function clickAt(
  audio: AudioContext,
  output: AudioNode,
  at: number,
  isFirst: boolean,
) {
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.type = "triangle";
  tone.frequency.value = isFirst ? 1760 : 1175;
  volume.gain.setValueAtTime(0, at);
  volume.gain.linearRampToValueAtTime(isFirst ? 0.8 : 0.5, at + 0.001);
  volume.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  tone.connect(volume).connect(output);
  tone.start(at);
  tone.stop(at + 0.06);
}

const STRING_SECONDS = 3;

/** Plays a note like a plucked string. The result stops it. */
export function pluck(frequency: number) {
  const audio = getAudio();
  const now = audio.currentTime;
  const volume = audio.createGain();
  volume.gain.setValueAtTime(0, now);
  volume.gain.linearRampToValueAtTime(0.5, now + 0.005);
  volume.gain.exponentialRampToValueAtTime(0.001, now + STRING_SECONDS);
  volume.connect(audio.destination);
  // Small speakers have no low notes. The overtones make up for them.
  for (const [overtone, share] of [
    [1, 0.6],
    [2, 0.3],
    [3, 0.15],
    [4, 0.08],
  ]) {
    const tone = audio.createOscillator();
    const part = audio.createGain();
    tone.frequency.value = frequency * overtone;
    part.gain.value = share;
    tone.connect(part).connect(volume);
    tone.start(now);
    tone.stop(now + STRING_SECONDS);
  }
  return () => {
    volume.gain.cancelScheduledValues(audio.currentTime);
    volume.gain.setTargetAtTime(0, audio.currentTime, 0.03);
  };
}
