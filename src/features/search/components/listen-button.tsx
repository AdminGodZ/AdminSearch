"use client";

import { Volume2, VolumeOff } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  playSound,
  stopSound,
  useSound,
} from "@/features/search/components/use-sound";
import { cn } from "@/lib/utils";

const BARS = ["h-2.5", "h-4", "h-2"];

/** Bars that move while something is heard. */
function SoundWave() {
  return (
    <span aria-hidden="true" className="flex h-4 items-center gap-0.5">
      {BARS.map((height, index) => (
        <span
          key={height}
          className={cn(
            "w-[3px] animate-[sound-wave_420ms_ease-in-out_infinite_alternate] rounded-full bg-current motion-reduce:animate-none",
            height,
          )}
          style={{ animationDelay: `${index * -160}ms` }}
        />
      ))}
    </span>
  );
}

/** A loudspeaker that shows whether its sound plays, or cannot be had. */
export function SoundIcon({ state }: { state: ReturnType<typeof useSound> }) {
  if (state === "playing") return <SoundWave />;
  return state === "failed" ? (
    <VolumeOff className="size-5" strokeWidth={1.75} />
  ) : (
    <Volume2
      className={cn("size-5", state === "loading" && "animate-pulse")}
      strokeWidth={1.75}
    />
  );
}

/** Plays how a word is spoken. */
export function ListenButton({
  className,
  sound,
  word,
}: {
  className?: string;
  sound: string;
  word: string;
}) {
  const t = useTranslations("Search");
  const state = useSound(sound);
  const isOn = state === "playing" || state === "loading";

  return (
    <Button
      size="icon"
      variant="solid"
      aria-label={
        isOn
          ? t("listenStop")
          : state === "failed"
            ? t("listenFailed")
            : t("listenTo", { word })
      }
      title={state === "failed" ? t("listenFailed") : undefined}
      onClick={() => (isOn ? stopSound(sound) : playSound(sound))}
      className={cn("rounded-full", className)}
    >
      <SoundIcon state={state} />
    </Button>
  );
}
