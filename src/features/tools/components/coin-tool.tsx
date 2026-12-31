"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";

import { Kestrel } from "@/components/site/brand";
import { Button } from "@/components/ui/button";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { isMotionReduced } from "@/features/tools/lib/motion";
import { randomInteger } from "@/features/tools/lib/random";
import { cn } from "@/lib/utils";

const FLIP_MS = 1100;
/** An even number of half turns, so that it ends on the side it started. */
const HALF_TURNS = 8;

function Face({
  children,
  isBack = false,
}: {
  children: ReactNode;
  isBack?: boolean;
}) {
  return (
    <span
      className={cn(
        "absolute inset-0 flex items-center justify-center rounded-full bg-primary text-primary-foreground backface-hidden",
        isBack && "transform-[rotateX(180deg)]",
      )}
    >
      {children}
    </span>
  );
}

export default function CoinTool() {
  const t = useTranslations("Tools");
  /** Heads is up after an even number of half turns. */
  const [turns, setTurns] = useState(0);
  const [counts, setCounts] = useState({ heads: 0, tails: 0 });
  const [isInAir, setIsInAir] = useState(false);
  const total = counts.heads + counts.tails;
  const side = turns % 2 ? "tails" : "heads";

  const flip = () => {
    if (isInAir) return;
    setTurns(turns + HALF_TURNS + randomInteger(0, 1));
    setIsInAir(true);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: The search asked for one flip.
  useEffect(flip, []);

  useEffect(() => {
    if (!isInAir) return;
    const timeout = window.setTimeout(
      () => {
        setIsInAir(false);
        setCounts((before) => ({ ...before, [side]: before[side] + 1 }));
      },
      isMotionReduced() ? 0 : FLIP_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [isInAir, side]);

  return (
    <ToolStage className="flex items-center gap-5 py-5 pl-5 sm:gap-6">
      <button
        type="button"
        onClick={flip}
        aria-label={t("coinFlip")}
        className="size-24 shrink-0 cursor-pointer rounded-full perspective-midrange [--focus-pad:6px]"
      >
        <span
          className={cn(
            "block size-full",
            isInAir && "animate-[coin-hop_1100ms_ease-in-out]",
          )}
        >
          <span
            className="relative block size-full transition-transform ease-out transform-3d motion-reduce:transition-none"
            style={{
              transform: `rotateX(${turns * 180}deg)`,
              transitionDuration: `${FLIP_MS}ms`,
            }}
          >
            <Face>
              <Kestrel className="size-14" />
            </Face>
            <Face isBack>
              <span className="text-[56px] leading-none font-semibold">1</span>
            </Face>
          </span>
        </span>
      </button>
      <div className="flex min-w-0 flex-1 flex-wrap items-end justify-between gap-x-4 gap-y-2 pr-1">
        {/* Wide enough that the button does not move with the text. */}
        <div className="flex-1 basis-36">
          <p
            role="status"
            className="text-[32px] leading-10 tracking-[-0.03em]"
          >
            {isInAir || !total ? (
              <span className="text-muted-foreground">…</span>
            ) : (
              <span className="appear">{t(side)}</span>
            )}
          </p>
          <p className="text-sm leading-5 text-muted-foreground tabular-nums">
            {total > 1 ? t("coinCounts", counts) : "\u00a0"}
          </p>
        </div>
        <Button variant="solid" onClick={flip} aria-disabled={isInAir}>
          {t("coinFlip")}
        </Button>
      </div>
    </ToolStage>
  );
}
