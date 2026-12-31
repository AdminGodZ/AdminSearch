"use client";

import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { useWakeLock } from "@/features/tools/components/use-wake-lock";
import {
  clampBpm,
  MAX_BPM,
  MIN_BPM,
  tap,
  tempoName,
} from "@/features/tools/lib/rhythm";
import { clickAt, getAudio } from "@/features/tools/lib/sound";
import { cn } from "@/lib/utils";

const DEFAULT_BPM = 100;
const BEATS = ["1", "2", "3", "4", "5", "6"];
const CHECK_MS = 25;
/** How far ahead clicks are planned, in seconds. */
const AHEAD = 0.12;
/** The timers of a hidden tab only run once a second. */
const AHEAD_HIDDEN = 1.3;

/** Plays the clicks, and says which one of the bar is heard right now. */
function useBeat(isPlaying: boolean, bpm: number, beats: number) {
  const [current, setCurrent] = useState<number>();
  const tempo = useRef({ bpm, beats });

  useEffect(() => {
    // A new tempo starts with the next click, not with a new bar.
    tempo.current = { bpm, beats };
  }, [bpm, beats]);

  useEffect(() => {
    if (!isPlaying) return;

    const audio = getAudio();
    const output = audio.createGain();
    output.connect(audio.destination);
    const planned: { at: number; beat: number }[] = [];
    let next = { at: audio.currentTime + 0.05, beat: 0 };

    const plan = () => {
      const until =
        audio.currentTime + (document.hidden ? AHEAD_HIDDEN : AHEAD);
      // After a break of the timers, it goes on from now.
      if (next.at < audio.currentTime) next.at = audio.currentTime;
      while (next.at < until) {
        clickAt(audio, output, next.at, next.beat === 0);
        planned.push(next);
        next = {
          at: next.at + 60 / tempo.current.bpm,
          beat: (next.beat + 1) % tempo.current.beats,
        };
      }
    };
    let frame = 0;
    const show = () => {
      while (planned.length && planned[0].at <= audio.currentTime)
        setCurrent(planned.shift()?.beat);
      frame = requestAnimationFrame(show);
    };

    plan();
    show();
    const interval = window.setInterval(plan, CHECK_MS);
    document.addEventListener("visibilitychange", plan);
    return () => {
      window.clearInterval(interval);
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", plan);
      output.disconnect();
      setCurrent(undefined);
    };
  }, [isPlaying]);

  return current;
}

export default function MetronomeTool({ bpm: start }: { bpm?: number }) {
  const t = useTranslations("Tools");
  const [bpm, setBpm] = useState(clampBpm(start ?? DEFAULT_BPM));
  const [beats, setBeats] = useState("4");
  const [isPlaying, setIsPlaying] = useState(false);
  const taps = useRef<number[]>([]);
  const current = useBeat(isPlaying, bpm, Number(beats));
  useWakeLock(isPlaying);

  const handleTap = (time: number) => {
    const { bpm: tapped, taps: next } = tap(taps.current, time);
    taps.current = next;
    if (tapped) setBpm(tapped);
  };

  return (
    <>
      <ToolStage className="py-4">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="flex items-baseline gap-2 px-2">
            <span className="text-[56px] leading-[64px] tracking-[-0.03em] tabular-nums">
              {bpm}
            </span>
            <span className="text-sm leading-5 text-muted-foreground">
              {t("metronomeUnit")} · {tempoName(bpm)}
            </span>
          </p>
          <div className="flex items-center gap-1 max-sm:w-full sm:pr-1">
            <Button
              variant="ghost"
              title={t("metronomeTapHint")}
              // The moment of the touch, not of letting go.
              onPointerDown={(event) => handleTap(event.timeStamp)}
              onKeyDown={(event) => {
                if (!event.repeat && [" ", "Enter"].includes(event.key))
                  handleTap(event.timeStamp);
              }}
            >
              {t("metronomeTap")}
            </Button>
            <Button
              variant="solid"
              className="ml-auto min-w-24 sm:ml-1"
              onClick={() => setIsPlaying(!isPlaying)}
            >
              {t(isPlaying ? "stop" : "start")}
            </Button>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("metronomeSlower")}
            onClick={() => setBpm(clampBpm(bpm - 1))}
          >
            <Minus className="size-4.5" />
          </Button>
          <input
            type="range"
            min={MIN_BPM}
            max={MAX_BPM}
            value={bpm}
            aria-label={t("metronomeTempo")}
            onChange={(event) => setBpm(Number(event.target.value))}
            className="slider min-w-0 flex-1"
            style={
              {
                "--part": `${((bpm - MIN_BPM) / (MAX_BPM - MIN_BPM)) * 100}%`,
              } as CSSProperties
            }
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("metronomeFaster")}
            onClick={() => setBpm(clampBpm(bpm + 1))}
          >
            <Plus className="size-4.5" />
          </Button>
        </div>
        <div aria-hidden="true" className="mt-3 flex gap-1.5 px-1">
          {BEATS.slice(0, Number(beats)).map((beat, index) => (
            <span
              key={beat}
              className={cn(
                "h-8 flex-1 rounded-full",
                index === current
                  ? index
                    ? "bg-primary"
                    : "bg-vivid"
                  : "bg-muted transition-colors duration-300",
              )}
            />
          ))}
        </div>
      </ToolStage>
      <div className="-mx-2 mt-2 flex items-center justify-between gap-3">
        <span className="pl-2 text-[13px] text-muted-foreground">
          {t("metronomeBeats")}
        </span>
        <Segmented
          label={t("metronomeBeats")}
          options={BEATS.map((beat) => ({ label: beat, value: beat }))}
          value={beats}
          onValueChange={setBeats}
        />
      </div>
    </>
  );
}
