"use client";

import { Mic, MicOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { usePitch } from "@/features/tools/components/use-pitch";
import { useWakeLock } from "@/features/tools/components/use-wake-lock";
import {
  frequencyOf,
  INSTRUMENTS,
  type Instrument,
} from "@/features/tools/lib/pitch";
import { pluck } from "@/features/tools/lib/sound";
import { cn } from "@/lib/utils";

const NAMES = Object.keys(INSTRUMENTS) as Instrument[];
/** Closer than that nobody hears a difference. */
const IN_TUNE = 5;
const LIT_MS = 600;

export default function TunerTool({
  instrument: start = "guitar",
}: {
  instrument?: Instrument;
}) {
  const t = useTranslations("Tools");
  const [instrument, setInstrument] = useState(start);
  const { heard, start: listen, state, stop } = usePitch();
  const [plucked, setPlucked] = useState<number>();
  const silence = useRef<() => void>(undefined);
  const isOn = state === "on";
  useWakeLock(isOn);

  /** German calls the note below C "H". */
  const names = t("tunerNotes").split(" ");
  const nameOf = (note: number) => names[note % names.length];
  const isInTune = heard && Math.abs(heard.cents) <= IN_TUNE;

  useEffect(() => {
    if (plucked === undefined) return;
    const timeout = window.setTimeout(() => setPlucked(undefined), LIT_MS);
    return () => window.clearTimeout(timeout);
  }, [plucked]);
  useEffect(() => () => silence.current?.(), []);

  const hint = isOn
    ? heard
      ? isInTune
        ? "tuner.inTune"
        : heard.cents < 0
          ? "tuner.tooLow"
          : "tuner.tooHigh"
      : "tuner.play"
    : state === "refused"
      ? "tuner.refused"
      : state === "missing"
        ? "tuner.missing"
        : "tuner.ready";

  return (
    <>
      <ToolStage className="py-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3 px-2">
            {isOn ? (
              <p
                className={cn(
                  "min-w-16 text-[56px] leading-[64px] tracking-[-0.03em]",
                  heard ? isInTune && "text-rise" : "text-muted-foreground",
                )}
              >
                {heard ? (
                  <>
                    {nameOf(heard.note)}
                    <span className="text-xl tracking-normal text-muted-foreground">
                      {Math.floor(heard.note / 12) - 1}
                    </span>
                  </>
                ) : (
                  "–"
                )}
              </p>
            ) : null}
            <p
              role="status"
              className={cn(
                "text-[15px] leading-6 text-pretty",
                isOn || "min-h-16 content-center",
              )}
            >
              {t(hint)}
            </p>
          </div>
          <Button
            variant="solid"
            onClick={isOn ? stop : listen}
            aria-disabled={state === "asking"}
            className="mr-1 px-4"
          >
            {isOn ? (
              <MicOff className="size-4.5" strokeWidth={1.75} />
            ) : (
              <Mic className="size-4.5" strokeWidth={1.75} />
            )}
            {t(isOn ? "stop" : "tunerListen")}
          </Button>
        </div>

        {/* Left is too low, right is too high. */}
        <div
          aria-hidden="true"
          className="relative mx-1 mt-2 h-8 overflow-hidden rounded-lg bg-muted"
        >
          <span
            className={cn(
              "absolute inset-y-0 left-1/2 w-[10%] -translate-x-1/2 transition-colors",
              isInTune ? "bg-rise" : "bg-selected",
            )}
          />
          {heard ? (
            <span
              className="absolute inset-y-1 w-1.5 -translate-x-1/2 rounded-sm bg-foreground transition-[left] duration-100"
              style={{ left: `${50 + heard.cents * 0.96}%` }}
            />
          ) : null}
        </div>

        <ul
          aria-label={t("tunerStrings")}
          className="mt-3 grid auto-cols-fr grid-flow-col gap-1.5 px-1"
        >
          {INSTRUMENTS[instrument].map((note) => (
            <li key={note}>
              <Button
                aria-label={t("tunerPlay", {
                  note: `${nameOf(note)}${Math.floor(note / 12) - 1}`,
                })}
                onClick={() => {
                  silence.current?.();
                  silence.current = pluck(frequencyOf(note));
                  setPlucked(note);
                }}
                className={cn(
                  "h-12 w-full px-0 text-base",
                  (heard?.note === note || plucked === note) &&
                    "bg-selected text-selected-foreground",
                )}
              >
                {nameOf(note)}
              </Button>
            </li>
          ))}
        </ul>
      </ToolStage>
      <div className="-mx-2 mt-2">
        <Segmented
          label={t("tunerInstrument")}
          options={NAMES.map((value) => ({
            label: t(`instruments.${value}`),
            value,
          }))}
          value={instrument}
          onValueChange={(value) => setInstrument(value as Instrument)}
        />
      </div>
    </>
  );
}
