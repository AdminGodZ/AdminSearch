"use client";

import { RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { usePageTitle } from "@/features/tools/components/use-page-title";
import { formatDuration } from "@/features/tools/lib/duration";

type Watch = {
  /** Milliseconds until it stood still the last time. */
  before: number;
  startedAt?: number;
  /** When each lap ended, the last one first. */
  laps: number[];
};

const ZERO: Watch = { before: 0, laps: [] };

function hundredths(milliseconds: number) {
  return String(Math.floor(milliseconds / 10) % 100).padStart(2, "0");
}

function Time({ value }: { value: number }) {
  return (
    <>
      {formatDuration(value / 1000)}
      <span className="opacity-60">.{hundredths(value)}</span>
    </>
  );
}

export default function StopwatchTool() {
  const t = useTranslations("Tools");
  const [{ before, laps, startedAt }, setWatch] = useState(ZERO);
  const [now, setNow] = useState(0);
  const isRunning = startedAt !== undefined;
  const passed = before + (isRunning ? Math.max(now - startedAt, 0) : 0);

  usePageTitle(
    isRunning
      ? `${formatDuration(passed / 1000)} · ${t("names.stopwatch")}`
      : "",
  );

  useEffect(() => {
    if (!isRunning) return;
    let frame = 0;
    const tick = () => {
      setNow(Date.now());
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [isRunning]);

  /** The exact time, not the one of the last picture. */
  const read = () => before + (isRunning ? Date.now() - startedAt : 0);

  return (
    <>
      <ToolStage className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4">
        <p
          role="timer"
          className="px-2 text-[56px] leading-[64px] tracking-[-0.03em] tabular-nums"
        >
          <Time value={passed} />
        </p>
        <div className="flex items-center gap-1 max-sm:w-full sm:pr-1">
          {isRunning ? (
            <Button
              variant="ghost"
              onClick={() =>
                setWatch({ before, startedAt, laps: [read(), ...laps] })
              }
            >
              {t("stopwatchLap")}
            </Button>
          ) : passed ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("reset")}
              title={t("reset")}
              onClick={() => setWatch(ZERO)}
            >
              <RotateCcw className="size-5" strokeWidth={1.75} />
            </Button>
          ) : null}
          <Button
            variant="solid"
            className="ml-auto min-w-24 sm:ml-1"
            onClick={() =>
              setWatch(
                isRunning
                  ? { before: read(), laps }
                  : { before, laps, startedAt: Date.now() },
              )
            }
          >
            {t(isRunning ? "stop" : passed ? "resume" : "start")}
          </Button>
        </div>
      </ToolStage>
      {laps.length ? (
        <ol
          reversed
          className="mt-2 max-h-48 overflow-y-auto text-sm leading-7 tabular-nums"
        >
          {laps.map((end, index) => (
            <li key={end} className="flex justify-between gap-4">
              <span className="text-muted-foreground">
                {t("stopwatchLapNumber", { number: laps.length - index })}
              </span>
              <span className="ml-auto">
                <Time value={end - (laps[index + 1] ?? 0)} />
              </span>
              <span className="w-24 text-right text-muted-foreground">
                <Time value={end} />
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}
