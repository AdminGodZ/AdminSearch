"use client";

import { Turtle } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { Fragment, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  CardFooter,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import { SoundIcon } from "@/features/search/components/listen-button";
import {
  playSound,
  stopSound,
  useSound,
  useSoundPart,
} from "@/features/search/components/use-sound";
import type { Pronunciation, PronunciationCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

const SLOW = 0.5;

/** One way to say it. The parts that are not heard step back. */
function Way({
  isSlow,
  way: { label, sound, syllables },
}: {
  isSlow: boolean;
  way: Pronunciation;
}) {
  const t = useTranslations("Search");
  const state = useSound(sound);
  const isOn = state === "playing" || state === "loading";
  const spoken = useSoundPart(syllables, state === "playing");
  return (
    <button
      type="button"
      onClick={() =>
        isOn ? stopSound(sound) : playSound(sound, isSlow ? SLOW : 1)
      }
      className="group flex w-full cursor-pointer items-center gap-3 rounded-2xl p-2 text-left transition-colors hover:bg-hover"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-[scale] group-active:scale-[0.96]">
        <SoundIcon state={state} />
      </span>
      <span className="min-w-0">
        <span className="sr-only">
          {isOn ? t("listenStop") : t("listen")}:{" "}
        </span>
        {syllables.length ? (
          <span className="block text-lg leading-6 wrap-break-word">
            {syllables.map(({ isStressed, text }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: The same syllable can come twice, and they never change.
              <Fragment key={index}>
                {index ? (
                  <span className="px-1 text-muted-foreground">·</span>
                ) : null}
                <span
                  className={cn(
                    "transition-colors duration-75",
                    isStressed && "font-semibold",
                    state === "playing" &&
                      index !== spoken &&
                      "text-muted-foreground/60",
                  )}
                >
                  {text}
                </span>
              </Fragment>
            ))}
          </span>
        ) : null}
        {label ? (
          <span
            className={cn(
              "block",
              syllables.length
                ? "text-[13px] leading-5 text-muted-foreground"
                : "text-[15px] leading-6",
            )}
          >
            {label}
          </span>
        ) : null}
        {state === "failed" ? (
          <span className="block text-[13px] leading-5 text-muted-foreground">
            {t("listenFailed")}
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** How to say a word, to read and to hear. */
export function PronunciationCardPanel({
  card: { note, picture, ways, word },
  showThumbnails,
}: {
  card: PronunciationCard;
  showThumbnails: boolean;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const [isSlow, setIsSlow] = useState(false);
  const [isMissing, setIsMissing] = useState(false);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id={`${id}-title`}
            className="text-2xl leading-8 tracking-[-0.015em] wrap-break-word"
          >
            {word}
          </h2>
          {note ? (
            <p className="text-[13px] leading-5 text-pretty text-muted-foreground">
              {note}
            </p>
          ) : null}
        </div>
        {picture && showThumbnails && !isMissing ? (
          <Image
            src={picture}
            alt=""
            width={56}
            height={56}
            unoptimized
            className="size-14 shrink-0 rounded-xl object-cover"
            onError={() => setIsMissing(true)}
          />
        ) : null}
      </header>
      <ul className="-mx-2 mt-3 rounded-2xl bg-raised p-1.5">
        {ways.map((way) => (
          <li key={way.sound}>
            <Way way={way} isSlow={isSlow} />
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-center justify-between gap-4">
        <CardFooter notes={[t("cardsBy")]} className="mt-0" />
        <Button
          variant="ghost"
          aria-pressed={isSlow}
          onClick={() => setIsSlow(!isSlow)}
          className="-mr-2 h-8 gap-1.5 px-2.5 text-[13px] aria-pressed:bg-selected aria-pressed:text-selected-foreground"
        >
          <Turtle className="size-4" strokeWidth={1.75} />
          {t("listenSlowly")}
        </Button>
      </div>
    </CardShell>
  );
}
