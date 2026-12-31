"use client";

import { useEffect, useState } from "react";

import { findPitch, noteAt } from "@/features/tools/lib/pitch";
import { getAudio } from "@/features/tools/lib/sound";

/** Long enough for the lowest string of a bass. */
const SAMPLES = 4096;
const LISTEN_MS = 60;
/** The middle of the last ones. A single wrong one does not show. */
const KEPT = 5;
/** The last note stays for a while after the string has faded. */
const FORGET_MS = 1500;

export type Listening = "off" | "asking" | "on" | "refused" | "missing";

/** Follows the pitch that the microphone hears. Nothing is recorded or sent. */
export function usePitch() {
  const [state, setState] = useState<Listening>("off");
  const [stream, setStream] = useState<MediaStream>();
  const [heard, setHeard] = useState<ReturnType<typeof noteAt>>();

  const start = async () => {
    if (!navigator.mediaDevices) {
      setState("missing");
      return;
    }
    setState("asking");
    // While the click still counts. Later, the sound would stay off.
    getAudio();
    try {
      setStream(
        await navigator.mediaDevices.getUserMedia({
          // These are made for voices and would change or drop a string.
          audio: {
            autoGainControl: false,
            echoCancellation: false,
            noiseSuppression: false,
          },
        }),
      );
      setState("on");
    } catch (error) {
      setState(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "refused"
          : "missing",
      );
    }
  };
  const stop = () => {
    setStream(undefined);
    setState("off");
  };

  useEffect(() => {
    if (!stream) return;

    const audio = getAudio();
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    analyser.fftSize = SAMPLES;
    source.connect(analyser);
    const samples = new Float32Array(SAMPLES);
    let last: number[] = [];
    let heardAt = 0;

    const interval = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const pitch = findPitch(samples, audio.sampleRate);
      if (pitch) {
        heardAt = Date.now();
        last = [...last, pitch].slice(-KEPT);
        const middle = last.toSorted((one, other) => one - other);
        setHeard(noteAt(middle[Math.floor(middle.length / 2)]));
      } else if (Date.now() - heardAt > FORGET_MS) {
        last = [];
        setHeard(undefined);
      }
    }, LISTEN_MS);

    return () => {
      window.clearInterval(interval);
      source.disconnect();
      // The browser then no longer shows that the microphone is on.
      for (const track of stream.getTracks()) track.stop();
      setHeard(undefined);
    };
  }, [stream]);

  return { heard, start, state, stop };
}
