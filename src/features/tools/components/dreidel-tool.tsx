"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { isMotionReduced } from "@/features/tools/lib/motion";
import { randomInteger } from "@/features/tools/lib/random";
import { cn } from "@/lib/utils";

/** In the order in which they pass while it turns. */
const SIDES = [
  { id: "nun", letter: "נ" },
  { id: "gimel", letter: "ג" },
  { id: "hei", letter: "ה" },
  { id: "shin", letter: "ש" },
] as const;
const SPIN_MS = 2400;
/** A whole number of turns, so that every side is as likely as the others. */
const QUARTER_TURNS = 28;

/** A wooden block with four letters, a stem above and a point below. */
function Top({ isSpinning, turns }: { isSpinning: boolean; turns: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative block h-28 w-16 perspective-midrange",
        isSpinning &&
          "origin-bottom animate-[dreidel-sway_2400ms_ease-in-out] motion-reduce:animate-none",
      )}
    >
      <span className="absolute top-0 left-1/2 h-6 w-2.5 -translate-x-1/2 rounded-t-full bg-primary" />
      <span
        className="absolute top-5 left-0 block size-16 transition-transform ease-out transform-3d motion-reduce:transition-none"
        style={{
          transform: `rotateX(-10deg) rotateY(${turns * -90}deg)`,
          transitionDuration: `${SPIN_MS}ms`,
        }}
      >
        {SIDES.map(({ id, letter }, index) => {
          const shade = index % 2 ? "brightness-90" : undefined;
          return (
            <span
              key={id}
              className="absolute inset-0 transform-3d"
              style={{
                transform: `rotateY(${index * 90}deg) translateZ(2rem)`,
              }}
            >
              <span
                className={cn(
                  "absolute inset-0 grid place-items-center bg-primary text-[2.5rem] leading-none font-bold text-primary-foreground backface-hidden",
                  shade,
                )}
              >
                {letter}
              </span>
              {/* One of the four sides of the point. */}
              <span
                className={cn(
                  "absolute top-full left-0 h-[2.5rem] w-full origin-top transform-[rotateX(-53deg)] bg-primary backface-hidden [clip-path:polygon(0_0,100%_0,50%_100%)]",
                  shade,
                )}
              />
            </span>
          );
        })}
        <span className="absolute inset-0 transform-[rotateX(90deg)_translateZ(2rem)] bg-primary brightness-110" />
      </span>
    </span>
  );
}

export default function DreidelTool() {
  const t = useTranslations("Tools");
  /** Each quarter turn brings the next letter to the front. */
  const [turns, setTurns] = useState(0);
  const [isSpinning, setIsSpinning] = useState(false);
  const [hasLanded, setHasLanded] = useState(false);
  const side = SIDES[turns % SIDES.length] ?? SIDES[0];

  const spin = () => {
    if (isSpinning) return;
    setTurns(turns + QUARTER_TURNS + randomInteger(0, SIDES.length - 1));
    setIsSpinning(true);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: The search asked for one spin.
  useEffect(spin, []);

  useEffect(() => {
    if (!isSpinning) return;
    const timeout = window.setTimeout(
      () => {
        setIsSpinning(false);
        setHasLanded(true);
      },
      isMotionReduced() ? 0 : SPIN_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [isSpinning]);

  return (
    <ToolStage className="flex items-center gap-6 py-4 pl-6 sm:gap-8 sm:pl-8">
      <button
        type="button"
        onClick={spin}
        aria-label={t("dreidel.spin")}
        className="shrink-0 cursor-pointer rounded-2xl px-1"
      >
        <Top turns={turns} isSpinning={isSpinning} />
      </button>
      <div className="flex min-w-0 flex-1 flex-wrap items-end justify-between gap-x-4 gap-y-2 pr-1">
        {/* Wide enough that the button does not move with the text. */}
        <div role="status" className="flex-1 basis-40">
          {isSpinning || !hasLanded ? (
            <p className="text-[32px] leading-10 text-muted-foreground">…</p>
          ) : (
            <p className="appear text-[32px] leading-10 tracking-[-0.03em]">
              {t(`dreidel.names.${side.id}`)}
            </p>
          )}
          <p className="min-h-10 text-sm leading-5 text-pretty text-muted-foreground sm:min-h-5">
            {isSpinning || !hasLanded ? null : t(`dreidel.meanings.${side.id}`)}
          </p>
        </div>
        <Button variant="solid" onClick={spin} aria-disabled={isSpinning}>
          {t("dreidel.spin")}
        </Button>
      </div>
    </ToolStage>
  );
}
