"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ToolRow, ToolStage } from "@/features/tools/components/tool-stage";
import { useShuffle } from "@/features/tools/components/use-shuffle";
import { MAX_DICE, randomInteger, SIDES } from "@/features/tools/lib/random";
import { cn } from "@/lib/utils";

/** Where the dots of a die are, on a grid of 3 by 3. */
const DOTS = [
  [],
  [4],
  [2, 6],
  [2, 4, 6],
  [0, 2, 6, 8],
  [0, 2, 4, 6, 8],
  [0, 2, 3, 5, 6, 8],
];
/** The outline of the other dice, and where the middle of their number is. */
const SHAPES: Record<number, { path: string; middle: number }> = {
  4: { path: "M50 12 92 84H8Z", middle: 62 },
  8: { path: "M50 6 92 50 50 94 8 50Z", middle: 50 },
  10: { path: "M50 6 93 58 50 94 7 58Z", middle: 53 },
  12: { path: "M50 7 94 39 77 91H23L6 39Z", middle: 53 },
  20: { path: "M50 5 90 27V73L50 95 10 73V27Z", middle: 50 },
};

function Die({ sides, value }: { sides: number; value: number | undefined }) {
  const shape = SHAPES[sides];

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 100"
      className="size-full fill-primary stroke-primary"
      strokeLinejoin="round"
      strokeWidth="7"
    >
      {shape ? (
        <>
          <path d={shape.path} />
          <text
            x="50"
            y={shape.middle}
            textAnchor="middle"
            dominantBaseline="central"
            className="fill-primary-foreground stroke-none text-[34px] font-semibold tabular-nums"
          >
            {value}
          </text>
        </>
      ) : (
        <>
          <rect x="11" y="11" width="78" height="78" rx="14" />
          {DOTS[value ?? 0]?.map((spot) => (
            <circle
              key={spot}
              cx={28 + (spot % 3) * 22}
              cy={28 + Math.floor(spot / 3) * 22}
              r="8"
              className="fill-primary-foreground stroke-none"
            />
          ))}
        </>
      )}
    </svg>
  );
}

export default function DiceTool({ dice = [6] }: { dice?: number[] }) {
  const t = useTranslations("Tools");
  const [sides, setSides] = useState(dice);
  const {
    isShuffling,
    set,
    shuffle,
    value: values,
  } = useShuffle(() => sides.map((count) => randomInteger(1, count)));
  const total = values?.reduce((sum, value) => sum + value, 0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: The search asked for one roll.
  useEffect(shuffle, []);

  const change = (nextSides: number[], nextValues: number[] | undefined) => {
    setSides(nextSides);
    set(nextValues);
  };
  const size =
    sides.length <= 5 ? "size-20" : sides.length <= 12 ? "size-16" : "size-12";

  return (
    <>
      <ToolStage className="flex flex-wrap items-end justify-between gap-3 p-4">
        <ul className="flex min-h-20 min-w-0 flex-1 basis-64 flex-wrap items-center gap-1.5">
          {sides.map((count, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: Two dice of a kind differ in nothing else.
              key={index}
              className={cn(
                size,
                isShuffling && "animate-[die-shake_160ms_linear_infinite]",
              )}
              style={{ animationDelay: `${index * -37}ms` }}
            >
              <button
                type="button"
                title={t("diceRemove")}
                aria-label={t("diceRemoveOne", {
                  sides: count,
                  value: values?.[index] ?? 0,
                })}
                onClick={() =>
                  change(sides.toSpliced(index, 1), values?.toSpliced(index, 1))
                }
                className="block size-full cursor-pointer rounded-xl transition-[scale,opacity] hover:opacity-80 active:scale-95"
              >
                <Die sides={count} value={values?.[index]} />
              </button>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex items-center gap-4">
          <p
            role="status"
            aria-busy={isShuffling}
            className={cn(
              "text-[32px] leading-10 tracking-[-0.03em] tabular-nums transition-colors",
              isShuffling && "text-muted-foreground",
            )}
          >
            {total === undefined || !sides.length ? null : (
              // One die already shows its number.
              <span className={cn(sides.length === 1 && "sr-only")}>
                <span className="sr-only">{t("diceTotal")} </span>
                {total}
              </span>
            )}
          </p>
          <Button
            variant="solid"
            onClick={shuffle}
            aria-disabled={!sides.length}
          >
            {t("diceRoll")}
          </Button>
        </div>
      </ToolStage>
      <ToolRow>
        {SIDES.map((count) => (
          <Button
            key={count}
            variant="ghost"
            aria-label={t("diceAdd", { sides: count })}
            aria-disabled={sides.length >= MAX_DICE}
            onClick={() => {
              if (sides.length >= MAX_DICE) return;
              change(
                [...sides, count],
                values && [...values, randomInteger(1, count)],
              );
            }}
            className="gap-1"
          >
            <Plus className="size-3.5" />
            {t("dieName", { sides: count })}
          </Button>
        ))}
      </ToolRow>
    </>
  );
}
