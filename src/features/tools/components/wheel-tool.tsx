"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { isMotionReduced } from "@/features/tools/lib/motion";
import { randomInteger } from "@/features/tools/lib/random";
import { cn } from "@/lib/utils";

const SPIN_MS = 4200;
const FULL_TURNS = 5;
const MAX_ENTRIES = 60;
const NUMBERS = "1\n2\n3\n4\n5\n6\n7\n8";
/** Names have less room the more there are. */
const NAME_LENGTH = 14;

const FILLS = [
  { slice: "fill-primary", name: "fill-primary-foreground" },
  { slice: "fill-selected", name: "fill-selected-foreground" },
  { slice: "fill-brand", name: "fill-brand-foreground" },
  { slice: "fill-focus", name: "fill-foreground" },
];

function fillOf(index: number, count: number) {
  // The last slice also touches the first one.
  const isLastLikeFirst = index === count - 1 && index % FILLS.length === 0;
  return FILLS[isLastLikeFirst && index ? 1 : index % FILLS.length];
}

/** A point on the edge, so many degrees from the top. */
function pointAt(degrees: number) {
  const angle = (degrees * Math.PI) / 180;
  // Rounded, as the last digits differ between the server and the browser.
  return `${(100 + 100 * Math.sin(angle)).toFixed(2)} ${(100 - 100 * Math.cos(angle)).toFixed(2)}`;
}

function shorten(name: string) {
  return name.length > NAME_LENGTH
    ? `${name.slice(0, NAME_LENGTH - 1).trimEnd()}…`
    : name;
}

function Wheel({
  entries,
  kinds,
  turn,
}: {
  entries: string[];
  /** After so many entries they repeat, and so do their colors. */
  kinds: number;
  turn: number;
}) {
  const step = 360 / entries.length;
  const fontSize = Math.min(15, Math.max(5, 260 / entries.length));

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 200"
      className="size-full transition-transform ease-[cubic-bezier(0.12,0.7,0.1,1)] motion-reduce:transition-none"
      style={{
        transform: `rotate(${turn}deg)`,
        transitionDuration: `${SPIN_MS}ms`,
      }}
    >
      {entries.map((entry, index) => {
        const fill = fillOf(index % kinds, kinds);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: Entries can be the same, and only their place tells them apart.
          <g key={index}>
            {entries.length === 1 ? (
              <circle cx="100" cy="100" r="100" className={fill.slice} />
            ) : (
              <path
                d={`M100 100 ${pointAt(index * step)}A100 100 0 0 1 ${pointAt((index + 1) * step)}Z`}
                className={fill.slice}
              />
            )}
            <text
              x="190"
              y="100"
              textAnchor="end"
              dominantBaseline="central"
              transform={`rotate(${((index + 0.5) * step - 90).toFixed(2)} 100 100)`}
              fontSize={fontSize.toFixed(1)}
              className={cn("font-medium", fill.name)}
            >
              {shorten(entry)}
            </text>
          </g>
        );
      })}
      <circle cx="100" cy="100" r="13" className="fill-raised" />
    </svg>
  );
}

export default function WheelTool({ isYesOrNo }: { isYesOrNo?: boolean }) {
  const t = useTranslations("Tools");
  const id = useId();
  const [text, setText] = useState(
    isYesOrNo ? `${t("yes")}\n${t("no")}` : NUMBERS,
  );
  const [turn, setTurn] = useState(0);
  const [winner, setWinner] = useState<string>();
  const [next, setNext] = useState<string>();

  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_ENTRIES);
  // Two halves with the same two words look more like a wheel twice.
  const entries =
    isYesOrNo && lines.length === 2 ? [...lines, ...lines] : lines;

  const spin = () => {
    if (next !== undefined || !entries.length) return;
    const index = randomInteger(0, entries.length - 1);
    const step = 360 / entries.length;
    // Somewhere on the slice, but never on a line between two.
    const place = (index + randomInteger(12, 88) / 100) * step;
    setTurn(turn + FULL_TURNS * 360 + ((720 - place - (turn % 360)) % 360));
    setWinner(undefined);
    setNext(entries[index]);
  };

  useEffect(() => {
    if (next === undefined) return;
    const timeout = window.setTimeout(
      () => {
        setWinner(next);
        setNext(undefined);
      },
      isMotionReduced() ? 0 : SPIN_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [next]);

  return (
    <ToolStage className="flex items-center gap-x-6 gap-y-4 p-4 max-sm:flex-col">
      <button
        type="button"
        onClick={spin}
        aria-label={t("wheelSpin")}
        disabled={!entries.length}
        className="relative size-60 shrink-0 cursor-pointer rounded-full [--focus-pad:6px]"
      >
        {entries.length ? (
          <Wheel entries={entries} kinds={lines.length} turn={turn} />
        ) : (
          <span className="block size-full rounded-full bg-muted" />
        )}
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="absolute -top-2 left-1/2 size-7 -translate-x-1/2 fill-foreground stroke-raised"
          strokeLinejoin="round"
          strokeWidth="3"
        >
          <path d="M4 3H20L12 21Z" />
        </svg>
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-3 self-stretch">
        <div className="flex items-center justify-between gap-3">
          <p
            role="status"
            className={cn(
              "min-w-0 tracking-[-0.03em] wrap-anywhere",
              (winner ?? "").length > NAME_LENGTH
                ? "text-xl leading-10"
                : "text-[32px] leading-10",
            )}
          >
            {winner === undefined ? (
              <span className="text-muted-foreground">
                {next === undefined ? null : "…"}
              </span>
            ) : (
              <span className="appear">{winner}</span>
            )}
          </p>
          <Button
            variant="solid"
            onClick={spin}
            aria-disabled={next !== undefined || !entries.length}
          >
            {t("wheelSpin")}
          </Button>
        </div>
        <label
          htmlFor={`${id}-entries`}
          className="text-[13px] leading-5 text-muted-foreground"
        >
          {t("wheelEntries")}
        </label>
        <textarea
          id={`${id}-entries`}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setWinner(undefined);
          }}
          readOnly={next !== undefined}
          className="-mt-2 min-h-32 w-full flex-1 resize-none rounded-xl bg-muted px-3.5 py-2.5 text-sm leading-6 outline-hidden transition-colors focus:bg-focus"
        />
      </div>
    </ToolStage>
  );
}
