"use client";

import { Flag, Timer, Trophy, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  GameBar,
  GameFact,
  LEVELS,
  type Level,
  LevelSelect,
} from "@/features/tools/components/games/game-parts";
import { useBest } from "@/features/tools/components/games/use-best";
import { useSeconds } from "@/features/tools/components/games/use-seconds";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { formatDuration } from "@/features/tools/lib/duration";
import {
  type Cell,
  MINE_SIZES,
  minesLeft,
  newMineField,
  openCell,
  toggleFlag,
} from "@/features/tools/lib/games/minesweeper";
import { draw } from "@/features/tools/lib/random";
import { cn } from "@/lib/utils";

/** Holding a finger on a cell for so long sets a flag. */
const HOLD_MS = 350;
/** Below this width of the page, large fields are higher than wide. */
const NARROW = "(width < 40rem)";

const NUMBER_COLORS = [
  "",
  "text-link",
  "text-rise",
  "text-fall",
  "text-visited",
  "text-warmth",
  "text-rain",
  "text-foreground",
  "text-muted-foreground",
];

function Mine() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-[70%] fill-current stroke-current"
      strokeWidth="2.4"
      strokeLinecap="round"
    >
      <circle cx="12" cy="12" r="5.5" />
      <path d="M12 3v18M3 12h18M5.8 5.8l12.4 12.4M18.2 5.8 5.8 18.2" />
    </svg>
  );
}

export default function MinesweeperGame() {
  const t = useTranslations("Tools");
  const [level, setLevel] = useState<Level>("easy");
  const [field, setField] = useState(() => newMineField(MINE_SIZES.easy.wide));
  const [isFlagging, setIsFlagging] = useState(false);
  /** The one cell that the tab key goes to. */
  const [active, setActive] = useState(0);
  const { cells, columns, hit, status } = field;
  const isOver = status === "won" || status === "lost";
  const { resetSeconds, seconds: passed } = useSeconds(status === "playing");
  // Nobody wins in no time.
  const seconds = status === "won" ? Math.max(passed, 1) : passed;
  const { best, report } = useBest(`minesweeper.${level}`, "least");
  const grid = useRef<HTMLDivElement>(null);
  const hold = useRef<{ timeout: number; isDone: boolean }>(undefined);

  useEffect(() => {
    if (status === "won") report(seconds);
  }, [report, seconds, status]);

  const restart = (next = level) => {
    const isNarrow = window.matchMedia(NARROW).matches;
    setLevel(next);
    setField(newMineField(MINE_SIZES[next][isNarrow ? "narrow" : "wide"]));
    setActive(0);
    setIsFlagging(false);
    resetSeconds();
  };

  const flag = (index: number) =>
    setField((before) => toggleFlag(before, index));
  const press = (index: number) => {
    // The click that ends a long press has already set its flag.
    if (hold.current?.isDone) {
      hold.current = undefined;
      return;
    }
    setActive(index);
    if (isFlagging && cells[index].state !== "open") flag(index);
    else setField(openCell(field, index, draw));
  };

  const move = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const column = active % columns;
    const next = {
      ArrowUp: active - columns,
      ArrowDown: active + columns,
      ArrowLeft: column ? active - 1 : -1,
      ArrowRight: column < columns - 1 ? active + 1 : -1,
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      if (!cells[next]) return;
      setActive(next);
      grid.current
        ?.querySelectorAll<HTMLButtonElement>("button")
        [next]?.focus();
    } else if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      flag(active);
    }
  };

  const nameOf = (cell: Cell, index: number) => {
    const place = {
      column: (index % columns) + 1,
      row: Math.floor(index / columns) + 1,
    };
    if (isOver && cell.hasMine) return t("minesweeper.mine", place);
    if (cell.state === "flagged") return t("minesweeper.flagged", place);
    if (cell.state === "covered") return t("minesweeper.covered", place);
    if (!cell.near) return t("minesweeper.empty", place);
    return t("minesweeper.near", { ...place, count: cell.near });
  };

  return (
    <>
      <ToolStage>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: The keys only move between its buttons. */}
        <div
          ref={grid}
          onKeyDown={move}
          onContextMenu={(event) => event.preventDefault()}
          className={cn(
            "mx-auto grid touch-manipulation gap-0.5 select-none [-webkit-touch-callout:none]",
            columns === 10 && "max-w-112",
          )}
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            // Numbers fill the same part of a cell at any size.
            containerType: "inline-size",
          }}
        >
          {cells.map((cell, index) => {
            const isShown = isOver && cell.hasMine;
            const isWrong =
              status === "lost" && cell.state === "flagged" && !cell.hasMine;
            return (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: A cell is its place.
                key={index}
                type="button"
                tabIndex={index === active ? 0 : -1}
                aria-label={nameOf(cell, index)}
                onClick={() => press(index)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  // On a touch screen, holding has already done it.
                  if (!hold.current?.isDone) flag(index);
                }}
                onPointerDown={(event) => {
                  if (event.pointerType !== "touch") return;
                  const current = {
                    isDone: false,
                    timeout: window.setTimeout(() => {
                      current.isDone = true;
                      navigator.vibrate?.(15);
                      flag(index);
                    }, HOLD_MS),
                  };
                  hold.current = current;
                }}
                onPointerUp={() => window.clearTimeout(hold.current?.timeout)}
                onPointerCancel={() => {
                  window.clearTimeout(hold.current?.timeout);
                  hold.current = undefined;
                }}
                className={cn(
                  "flex aspect-square items-center justify-center rounded-[22%] leading-none font-semibold tabular-nums transition-colors duration-150",
                  cell.state === "open"
                    ? "bg-muted"
                    : "bg-primary/25 hover:bg-primary/35",
                  isOver && cell.state !== "open" && "hover:bg-primary/25",
                  index === hit && "bg-fall text-raised",
                  isWrong && "opacity-60",
                  NUMBER_COLORS[cell.near],
                )}
                style={{ fontSize: `${58 / columns}cqw` }}
              >
                {isWrong ? (
                  <X className="size-[70%] text-fall" strokeWidth={2.5} />
                ) : cell.state === "flagged" ? (
                  <Flag
                    className="size-[62%] fill-brand text-brand"
                    strokeWidth={2.5}
                  />
                ) : isShown ? (
                  <span
                    className={cn(
                      "flex size-full items-center justify-center",
                      index === hit ? "text-raised" : "text-foreground",
                    )}
                  >
                    <Mine />
                  </span>
                ) : cell.state === "open" && cell.near ? (
                  cell.near
                ) : null}
              </button>
            );
          })}
        </div>
        {isOver ? (
          <div className="appear mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pl-1">
            <div role="status" className="min-w-0">
              <p className="text-xl leading-7 tracking-[-0.02em]">
                {status === "won" ? t("games.won") : t("minesweeper.lost")}
              </p>
              <p className="text-sm leading-5 text-muted-foreground tabular-nums">
                {formatDuration(seconds)}
                {best === undefined ? null : (
                  <> · {t("games.best", { result: formatDuration(best) })}</>
                )}
              </p>
            </div>
            <Button variant="solid" onClick={() => restart()}>
              {t("games.again")}
            </Button>
          </div>
        ) : null}
      </ToolStage>
      <GameBar onRestart={() => restart()}>
        <LevelSelect levels={LEVELS} value={level} onChange={restart} />
        <Button
          variant="ghost"
          aria-pressed={isFlagging}
          title={t("minesweeper.flagHint")}
          onClick={() => setIsFlagging(!isFlagging)}
          className="h-9 gap-1.5 px-2.5 tabular-nums aria-pressed:bg-selected aria-pressed:text-selected-foreground"
        >
          <Flag className="size-4" />
          <span className="sr-only">{t("minesweeper.flag")}</span>
          {minesLeft(field)}
        </Button>
        <GameFact icon={<Timer />} label={t("games.time")}>
          {formatDuration(seconds)}
        </GameFact>
        {best === undefined ? null : (
          <GameFact icon={<Trophy />} label={t("games.bestLabel")}>
            {formatDuration(best)}
          </GameFact>
        )}
      </GameBar>
    </>
  );
}
