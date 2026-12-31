"use client";

import { Grid2x2, Timer, Trophy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
  GameBar,
  GameFact,
  GameNote,
  LEVELS,
  type Level,
  LevelSelect,
} from "@/features/tools/components/games/game-parts";
import { useBest } from "@/features/tools/components/games/use-best";
import { useGridFocus } from "@/features/tools/components/games/use-grid-focus";
import { useSeconds } from "@/features/tools/components/games/use-seconds";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { formatDuration } from "@/features/tools/lib/duration";
import {
  hasTileMoves,
  matchingTiles,
  newTileBoard,
  removeTiles,
  TILE_PENALTY,
  TILE_SECONDS,
  TILE_SIZES,
  type TileBoard,
} from "@/features/tools/lib/games/color-tiles";
import { cn } from "@/lib/utils";

/** Below this width of the page, the fields are higher than wide. */
const NARROW = "(width < 40rem)";

/** Each color also has its own shape, for those who mix some of them up. */
const LOOKS = [
  {
    name: "red",
    color: "oklch(0.6 0.19 27)",
    shape: "M12 6a6 6 0 100 12 6 6 0 000-12",
  },
  { name: "blue", color: "oklch(0.52 0.13 250)", shape: "M7 7h10v10H7z" },
  { name: "yellow", color: "oklch(0.82 0.15 88)", shape: "M12 6l6.5 11h-13z" },
  { name: "green", color: "oklch(0.6 0.13 155)", shape: "M12 5l7 7-7 7-7-7z" },
  {
    name: "violet",
    color: "oklch(0.55 0.17 305)",
    shape: "M10 6h4v4h4v4h-4v4h-4v-4H6v-4h4z",
  },
  { name: "lightBlue", color: "oklch(0.79 0.09 220)", shape: "M6 10h12v4H6z" },
  { name: "orange", color: "oklch(0.72 0.16 55)", shape: "M10 6h4v12h-4z" },
  {
    name: "pink",
    color: "oklch(0.77 0.12 350)",
    shape: "M12 18.5l-6.5-11h13z",
  },
  {
    name: "gray",
    color: "oklch(0.52 0.02 240)",
    shape: "M7 6l5 4 5-4v4l-5 4-5-4zM7 13l5 4 5-4v3l-5 4-5-4z",
  },
] as const;

type State = {
  /** Missing until there is a browser that can throw the tiles. */
  board?: TileBoard;
  score: number;
  /** Wrong clicks. */
  misses: number;
  /** What just went away, for one last look at it. */
  gone: { cell: number; color: number }[];
};

function Tile({ color, isGone }: { color: number; isGone?: boolean }) {
  const look = LOOKS[color];

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={cn(
        "pointer-events-none absolute inset-0 size-full",
        isGone &&
          "animate-out duration-300 ease-out fill-mode-forwards fade-out zoom-out-50 motion-reduce:hidden",
      )}
    >
      <rect width="24" height="24" rx="5" style={{ fill: look.color }} />
      <path d={look.shape} fill="#fff" fillOpacity="0.55" />
    </svg>
  );
}

export default function ColorTilesGame() {
  const t = useTranslations("Tools");
  const [level, setLevel] = useState<Level>("easy");
  const [{ board, gone, misses, score }, setState] = useState<State>({
    score: 0,
    misses: 0,
    gone: [],
  });
  const [isStarted, setIsStarted] = useState(false);
  const { cells = [], columns = 1 } = board ?? {};
  const isStuck = isStarted && board !== undefined && !hasTileMoves(board);
  const [isOut, setIsOut] = useState(false);
  const isOver = isStuck || isOut;
  const { resetSeconds, seconds } = useSeconds(isStarted && !isOver);
  const left = Math.max(TILE_SECONDS - seconds - misses * TILE_PENALTY, 0);
  const { best, report } = useBest(`colorTiles.${level}`, "most");
  const { active, grid, move, setActive } = useGridFocus(columns, cells.length);

  const restart = (next = level) => {
    const isNarrow = window.matchMedia(NARROW).matches;
    setLevel(next);
    setState({
      board: newTileBoard(TILE_SIZES[next][isNarrow ? "narrow" : "wide"]),
      score: 0,
      misses: 0,
      gone: [],
    });
    setIsStarted(false);
    setIsOut(false);
    setActive(0);
    resetSeconds();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: The tiles are thrown once, as soon as there is a browser.
  useEffect(() => restart(), []);

  useEffect(() => {
    if (!left) setIsOut(true);
  }, [left]);

  useEffect(() => {
    if (isOver) report(score);
  }, [isOver, report, score]);

  const press = (index: number) => {
    setActive(index);
    if (!board || isOver || cells[index] !== undefined) return;
    setIsStarted(true);
    const tiles = matchingTiles(board, index);
    setState({
      board: removeTiles(board, tiles),
      score: score + tiles.length,
      misses: misses + (tiles.length ? 0 : 1),
      gone: tiles.map((cell) => ({ cell, color: cells[cell] ?? 0 })),
    });
  };

  return (
    <>
      <ToolStage>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: The keys only move between its buttons. */}
        <div
          ref={grid}
          onKeyDown={move}
          className={cn(
            "grid touch-manipulation gap-px select-none",
            // As much room as the first field will take.
            !board && "aspect-3/4 sm:aspect-4/3",
          )}
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {cells.map((color, index) => {
            const last = gone.find(({ cell }) => cell === index);
            const place = {
              column: (index % columns) + 1,
              row: Math.floor(index / columns) + 1,
            };
            return (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: A cell is its place.
                key={index}
                type="button"
                tabIndex={index === active ? 0 : -1}
                aria-label={
                  color === undefined
                    ? t("colorTiles.empty", place)
                    : t("colorTiles.tile", {
                        ...place,
                        color: t(`colorTiles.colors.${LOOKS[color].name}`),
                      })
                }
                onClick={() => press(index)}
                className={cn(
                  "relative aspect-square rounded-[20%] bg-muted transition-colors",
                  color === undefined &&
                    !isOver &&
                    "cursor-pointer hover:bg-accent",
                )}
              >
                {color === undefined ? (
                  last && <Tile key={score} color={last.color} isGone />
                ) : (
                  <Tile color={color} />
                )}
              </button>
            );
          })}
        </div>
        {isOver ? (
          <GameNote
            takesFocus
            title={
              cells.every((color) => color === undefined)
                ? t("games.won")
                : isStuck
                  ? t("colorTiles.stuck")
                  : t("timerOver")
            }
            action={t("games.again")}
            onAction={() => restart()}
          >
            {t("colorTiles.result", { count: score })}
            {best === undefined ? null : (
              <> · {t("games.best", { result: best })}</>
            )}
          </GameNote>
        ) : null}
      </ToolStage>
      <GameBar onRestart={() => restart()}>
        <LevelSelect levels={LEVELS} value={level} onChange={restart} />
        <GameFact icon={<Timer />} label={t("colorTiles.left")}>
          <span
            key={misses}
            className={cn(misses > 0 && "animate-[miss_900ms_ease-out]")}
          >
            {formatDuration(left)}
          </span>
        </GameFact>
        <GameFact icon={<Grid2x2 />} label={t("games.scoreLabel")}>
          {score}
        </GameFact>
        {best === undefined ? null : (
          <GameFact
            icon={<Trophy />}
            label={t("games.bestLabel")}
            className="max-[23rem]:hidden"
          >
            {best}
          </GameFact>
        )}
      </GameBar>
      {isStarted ? null : (
        <p className="mt-2 text-[13px] leading-5 text-pretty text-muted-foreground">
          {t("colorTiles.rules", { seconds: TILE_PENALTY })}
        </p>
      )}
    </>
  );
}
