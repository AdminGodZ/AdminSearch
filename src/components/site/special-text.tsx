"use client";

import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

type SpecialTextProps = {
  children: string;
  /** Milliseconds between animation frames. */
  speed?: number;
  /** Seconds before the animation starts. */
  delay?: number;
  className?: string;
};

const RANDOM_CHARS = "_!X$0-+*#";
const NON_BREAKING_SPACE = " ";

function getRandomChar(previous?: string) {
  let char: string;

  do {
    char = RANDOM_CHARS[Math.floor(Math.random() * RANDOM_CHARS.length)];
  } while (char === previous);

  return char;
}

function getRandomString(length: number) {
  let value = "";

  for (let index = 0; index < length; index += 1) {
    value += getRandomChar(value.at(-1));
  }

  return value;
}

/**
 * The animation runs in two phases of `2 * length` frames each: random
 * characters first grow to the full width, then the real text is revealed one
 * character every two frames behind a blinking cursor.
 */
function renderFrame(text: string, frame: number) {
  const length = text.length;

  if (frame < length * 2) {
    const visible = Math.min(frame + 1, length);
    return (
      getRandomString(visible) + NON_BREAKING_SPACE.repeat(length - visible)
    );
  }

  const revealFrame = frame - length * 2;
  const revealed = Math.floor(revealFrame / 2);
  const cursor =
    revealed < length ? (revealFrame % 2 === 0 ? "_" : getRandomChar()) : "";

  return (
    text.slice(0, revealed) +
    cursor +
    getRandomString(Math.max(length - revealed - cursor.length, 0))
  );
}

export function SpecialText({
  children,
  speed = 20,
  delay = 0,
  className,
}: SpecialTextProps) {
  const [displayText, setDisplayText] = useState(() =>
    " ".repeat(children.length),
  );

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setDisplayText(children);
      return;
    }

    const totalFrames = children.length * 4;
    let frame = 0;
    let intervalId: number | undefined;

    const tick = () => {
      if (frame >= totalFrames) {
        window.clearInterval(intervalId);
        setDisplayText(children);
        return;
      }

      setDisplayText(renderFrame(children, frame));
      frame += 1;
    };

    const timeoutId = window.setTimeout(() => {
      tick();
      intervalId = window.setInterval(tick, speed);
    }, Math.max(delay, 0) * 1000);

    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
    };
  }, [children, delay, speed]);

  return (
    <span
      className={cn(
        "relative inline-block whitespace-pre align-top",
        className,
      )}
    >
      <span className="sr-only">{children}</span>
      <span aria-hidden="true" className="invisible">
        {children}
      </span>
      <span
        aria-hidden="true"
        className="absolute inset-0 inline-flex items-center overflow-hidden whitespace-pre"
      >
        {displayText}
      </span>
    </span>
  );
}
