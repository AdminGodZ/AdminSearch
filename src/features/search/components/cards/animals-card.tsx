"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import { SoundIcon } from "@/features/search/components/listen-button";
import {
  playSound,
  stopSound,
  useSound,
} from "@/features/search/components/use-sound";
import type { AnimalsCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Two lines of five, or three lines of three on a narrow screen. */
const FIRST_ITEMS = 10;
const FIRST_ON_NARROW = 9;

function Animal({
  item: { name, picture, sound },
  showThumbnails,
}: {
  item: AnimalsCard["items"][number];
  showThumbnails: boolean;
}) {
  const t = useTranslations("Search");
  const state = useSound(sound);
  const isOn = state === "playing" || state === "loading";
  const [isMissing, setIsMissing] = useState(false);
  const hasPicture = Boolean(picture) && showThumbnails && !isMissing;

  return (
    <button
      type="button"
      aria-pressed={isOn}
      title={state === "failed" ? t("listenFailed") : undefined}
      onClick={() => (isOn ? stopSound(sound) : playSound(sound))}
      className="group relative flex h-full w-full cursor-pointer flex-col items-center rounded-2xl px-1.5 pt-3 pb-2.5 transition-colors hover:bg-hover aria-pressed:bg-selected aria-pressed:text-selected-foreground"
    >
      {picture && hasPicture ? (
        <Image
          src={picture}
          alt=""
          width={112}
          height={112}
          unoptimized
          loading="lazy"
          className="size-16 object-contain transition-[scale] duration-200 group-active:scale-95 group-aria-pressed:scale-110 motion-reduce:transition-none sm:size-20"
          onError={() => setIsMissing(true)}
        />
      ) : null}
      {!hasPicture || state !== "idle" ? (
        <span
          className={cn(
            "grid h-5 place-items-center",
            hasPicture && "absolute top-2.5 right-2.5",
          )}
        >
          <SoundIcon state={state} />
        </span>
      ) : null}
      <span className="mt-1.5 max-w-full text-center text-[13px] leading-[1.125rem] wrap-break-word hyphens-auto">
        {name}
      </span>
    </button>
  );
}

/** Animals to hear, with a picture each. */
export function AnimalsCardPanel({
  card: { items },
  showThumbnails,
}: {
  card: AnimalsCard;
  showThumbnails: boolean;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={t("animalSounds")} />
      <ul className="-mx-2 mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-raised p-1.5 sm:grid-cols-5">
        {(isOpen ? items : items.slice(0, FIRST_ITEMS)).map((item, index) => (
          <li
            key={item.sound}
            className={cn(
              "min-w-0",
              !isOpen && index >= FIRST_ON_NARROW && "max-sm:hidden",
            )}
          >
            <Animal item={item} showThumbnails={showThumbnails} />
          </li>
        ))}
      </ul>
      {items.length > FIRST_ON_NARROW ? (
        <ShowAllButton
          count={items.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
        />
      ) : null}
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
