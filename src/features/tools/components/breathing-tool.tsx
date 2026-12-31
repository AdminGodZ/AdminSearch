"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { useWakeLock } from "@/features/tools/components/use-wake-lock";
import { formatDuration } from "@/features/tools/lib/duration";
import {
  BREATHING,
  type BreathingPattern,
  breathAt,
  breathingSeconds,
} from "@/features/tools/lib/rhythm";

const PATTERNS = Object.keys(BREATHING) as BreathingPattern[];
const MINUTES = ["1", "3", "5"];
const TICK_MS = 100;
/** The size of the disk with empty lungs. */
const EMPTY = 0.42;

export default function BreathingTool({
  pattern: start = "calm",
}: {
  pattern?: BreathingPattern;
}) {
  const t = useTranslations("Tools");
  const [pattern, setPattern] = useState(start);
  const [minutes, setMinutes] = useState("1");
  const [startedAt, setStartedAt] = useState<number>();
  const [now, setNow] = useState(0);
  const [isDone, setIsDone] = useState(false);

  const total = breathingSeconds(pattern, Number(minutes));
  const isRunning = startedAt !== undefined;
  const passed = isRunning ? Math.max(now - startedAt, 0) / 1000 : 0;
  const breath = breathAt(pattern, Math.min(passed, total - 0.001));

  useWakeLock(isRunning);

  useEffect(() => {
    if (startedAt === undefined) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      if (time - startedAt < total * 1000) return;
      setStartedAt(undefined);
      setIsDone(true);
    };
    tick();
    const interval = window.setInterval(tick, TICK_MS);
    return () => window.clearInterval(interval);
  }, [startedAt, total]);

  const toggle = () => {
    setIsDone(false);
    setNow(0);
    setStartedAt(isRunning ? undefined : Date.now());
  };
  /** Another choice starts over, so that a breath never changes midway. */
  const reset = () => {
    setIsDone(false);
    setStartedAt(undefined);
  };

  return (
    <>
      <ToolStage className="flex items-center gap-5 p-4 sm:gap-8">
        <div className="relative flex size-32 shrink-0 items-center justify-center sm:size-48">
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full bg-selected transition-transform ease-in-out"
            style={{
              transform: `scale(${isRunning && breath.isFull ? 1 : EMPTY})`,
              transitionDuration: isRunning
                ? `${breath.phase === "hold" ? 300 : breath.length * 1000}ms`
                : "600ms",
            }}
          />
          <span
            aria-hidden="true"
            className="relative text-[32px] tracking-[-0.03em] text-selected-foreground tabular-nums"
          >
            {isRunning ? Math.ceil(breath.left) : null}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <p
            role="status"
            className="text-2xl leading-8 tracking-[-0.02em] sm:text-[32px] sm:leading-10"
          >
            {t(
              isRunning
                ? `breathing.${breath.phase}`
                : isDone
                  ? "breathing.done"
                  : "breathing.ready",
            )}
          </p>
          <p className="text-sm leading-5 text-muted-foreground tabular-nums">
            {formatDuration(Math.ceil(total - passed))}
          </p>
          <Button variant="solid" className="mt-3 min-w-24" onClick={toggle}>
            {t(isRunning ? "stop" : "start")}
          </Button>
        </div>
      </ToolStage>
      <div className="-mx-2 mt-2 flex flex-wrap justify-between gap-2">
        <Segmented
          label={t("breathingPattern")}
          options={PATTERNS.map((value) => ({
            label: t(`breathingPatterns.${value}`),
            value,
          }))}
          value={pattern}
          onValueChange={(value) => {
            reset();
            setPattern(value as BreathingPattern);
          }}
        />
        <Segmented
          label={t("breathingLength")}
          options={MINUTES.map((value) => ({
            label: t("minutes", { count: value }),
            value,
          }))}
          value={minutes}
          onValueChange={(value) => {
            reset();
            setMinutes(value);
          }}
        />
      </div>
    </>
  );
}
