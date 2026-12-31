"use client";

import { RotateCcw, Volume2, VolumeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ToolRow, ToolStage } from "@/features/tools/components/tool-stage";
import { useAlarm } from "@/features/tools/components/use-alarm";
import { usePageTitle } from "@/features/tools/components/use-page-title";
import { useWakeLock } from "@/features/tools/components/use-wake-lock";
import {
  formatDuration,
  MAX_SECONDS,
  readDigits,
} from "@/features/tools/lib/duration";
import { cn } from "@/lib/utils";

const DEFAULT_SECONDS = 5 * 60;
const PRESET_MINUTES = [1, 3, 5, 10, 15, 30];
const MINUTE_MS = 60_000;
const TICK_MS = 100;

type Clock = {
  /** All times in milliseconds. */
  length: number;
  /** What was left when it stood still the last time. */
  left: number;
  endsAt?: number;
};

function set(length: number): Clock {
  return { length, left: length };
}

function start({ length, left }: Clock): Clock {
  return { length, left, endsAt: Date.now() + left };
}

export default function TimerTool({ seconds }: { seconds?: number }) {
  const t = useTranslations("Tools");
  const [clock, setClock] = useState(() =>
    set((seconds ?? DEFAULT_SECONDS) * 1000),
  );
  const [now, setNow] = useState(0);
  const [draft, setDraft] = useState<string>();
  const [isLoud, setIsLoud] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  const { endsAt, length } = clock;
  const isRunning = endsAt !== undefined;
  const left = isRunning
    ? Math.min(Math.max(endsAt - now, 0), clock.left)
    : clock.left;
  const isOver = isRunning && left === 0;
  const text = formatDuration(Math.ceil(left / 1000));

  useAlarm(endsAt, isLoud);
  useWakeLock(isRunning && !isOver);
  usePageTitle(
    isOver ? t("timerOver") : isRunning ? `${text} · ${t("names.timer")}` : "",
  );

  useEffect(() => {
    // The search already said how long, so there is nothing left to press.
    if (seconds) setClock(start);
  }, [seconds]);

  useEffect(() => {
    if (!isRunning) return;
    const tick = () => setNow(Date.now());
    tick();
    const interval = window.setInterval(tick, TICK_MS);
    return () => window.clearInterval(interval);
  }, [isRunning]);

  const begin = (milliseconds: number) => {
    setDraft(undefined);
    setClock(start(set(Math.min(milliseconds, MAX_SECONDS * 1000))));
  };
  /** The time that was typed, if any. */
  const take = () => {
    if (draft === undefined) return clock;
    setDraft(undefined);
    const typed = readDigits(draft).seconds;
    return typed ? set(typed * 1000) : clock;
  };

  return (
    <>
      <ToolStage
        className={cn(
          "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4",
          isOver && "bg-focus",
        )}
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 origin-left bg-selected transition-transform duration-100 ease-linear"
          style={{ transform: `scaleX(${isOver ? 0 : left / length})` }}
        />
        <div className="relative min-w-0">
          <input
            ref={inputRef}
            aria-label={t("timerTime")}
            inputMode="numeric"
            autoComplete="off"
            readOnly={isRunning}
            value={draft ?? text}
            onFocus={(event) => {
              if (!isRunning) event.currentTarget.select();
            }}
            onChange={(event) => setDraft(readDigits(event.target.value).text)}
            onBlur={() => setClock(take())}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !isRunning) setClock(start(take()));
              if (event.key === "Escape") setDraft(undefined);
            }}
            style={{ width: `${(draft ?? text).length * 0.6 + 0.2}em` }}
            className={cn(
              "block max-w-full rounded-xl bg-transparent px-2 text-[56px] leading-[64px] tracking-[-0.03em] tabular-nums outline-hidden transition-colors",
              isRunning
                ? "cursor-default"
                : "cursor-text hover:bg-hover focus:bg-focus",
            )}
          />
          <p role="status" className="sr-only">
            {isOver ? t("timerOver") : null}
          </p>
        </div>
        <div className="relative flex items-center gap-1 max-sm:w-full sm:pr-1">
          <Button
            variant="ghost"
            size="icon"
            aria-pressed={isLoud}
            aria-label={t("sound")}
            title={t(isLoud ? "soundOn" : "soundOff")}
            onClick={() => setIsLoud(!isLoud)}
          >
            {isLoud ? (
              <Volume2 className="size-5" strokeWidth={1.75} />
            ) : (
              <VolumeOff className="size-5" strokeWidth={1.75} />
            )}
          </Button>
          {isRunning ? (
            <Button
              variant="ghost"
              className="px-2.5"
              aria-label={t("timerAdd")}
              title={t("timerAdd")}
              onClick={() =>
                isOver
                  ? begin(MINUTE_MS)
                  : setClock({
                      length: length + MINUTE_MS,
                      left: left + MINUTE_MS,
                      endsAt: endsAt + MINUTE_MS,
                    })
              }
            >
              +{t("minutes", { count: 1 })}
            </Button>
          ) : null}
          {left < length && !isOver ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("reset")}
              title={t("reset")}
              onClick={() => setClock(set(length))}
            >
              <RotateCcw className="size-5" strokeWidth={1.75} />
            </Button>
          ) : null}
          <Button
            variant="solid"
            className="ml-auto min-w-24 sm:ml-1"
            onClick={() =>
              setClock(
                isOver
                  ? set(length)
                  : isRunning
                    ? { length, left }
                    : start(take()),
              )
            }
          >
            {t(
              isOver
                ? "stop"
                : isRunning
                  ? "pause"
                  : left < length
                    ? "resume"
                    : "start",
            )}
          </Button>
        </div>
      </ToolStage>
      <ToolRow>
        {PRESET_MINUTES.map((minutes) => (
          <Button
            key={minutes}
            variant="ghost"
            onClick={() => begin(minutes * MINUTE_MS)}
          >
            {t("minutes", { count: minutes })}
          </Button>
        ))}
      </ToolRow>
    </>
  );
}
