"use client";

import {
  Bird,
  Bug,
  Cat,
  Cherry,
  Egg,
  Feather,
  Fish,
  Flower2,
  type LucideIcon,
  Moon,
  Mountain,
  MousePointerClick,
  Rabbit,
  Snail,
  Squirrel,
  Sun,
  Timer,
  TreePine,
  Trophy,
  Turtle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Kestrel } from "@/components/site/brand";
import {
  GameBar,
  GameFact,
  GameNote,
  LEVELS,
  type Level,
  LevelSelect,
} from "@/features/tools/components/games/game-parts";
import { useBest } from "@/features/tools/components/games/use-best";
import { useSeconds } from "@/features/tools/components/games/use-seconds";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { formatDuration } from "@/features/tools/lib/duration";
import { shuffled } from "@/features/tools/lib/random";
import { cn } from "@/lib/utils";

/** How long two cards that do not fit stay open. */
const LOOK_MS = 900;
/** The last pair can be seen before the game says that it is over. */
const END_MS = 700;

const PICTURES = {
  bird: { Icon: Bird, color: "text-brand" },
  tree: { Icon: TreePine, color: "text-rise" },
  fish: { Icon: Fish, color: "text-rain" },
  sun: { Icon: Sun, color: "text-sun" },
  cat: { Icon: Cat, color: "text-visited" },
  mountain: { Icon: Mountain, color: "text-primary" },
  cherry: { Icon: Cherry, color: "text-fall" },
  turtle: { Icon: Turtle, color: "text-rise" },
  feather: { Icon: Feather, color: "text-rain" },
  egg: { Icon: Egg, color: "text-warmth" },
  rabbit: { Icon: Rabbit, color: "text-primary" },
  flower: { Icon: Flower2, color: "text-visited" },
  bug: { Icon: Bug, color: "text-fall" },
  snail: { Icon: Snail, color: "text-warmth" },
  squirrel: { Icon: Squirrel, color: "text-brand" },
  moon: { Icon: Moon, color: "text-primary" },
} satisfies Record<string, { Icon: LucideIcon; color: string }>;
type Picture = keyof typeof PICTURES;
const NAMES = Object.keys(PICTURES) as Picture[];

const SIZES: Record<Level, { pairs: number; grid: string }> = {
  easy: { pairs: 6, grid: "grid-cols-4 sm:grid-cols-6" },
  medium: { pairs: 12, grid: "grid-cols-4 sm:grid-cols-8" },
  hard: { pairs: 16, grid: "grid-cols-4 sm:grid-cols-8" },
};

type Game = {
  cards: Picture[];
  /** The cards of all pairs that were found. */
  found: number[];
  /** One or two cards that were just turned. */
  open: number[];
  moves: number;
};

/** The first cards are the same on the server and in the browser. */
function deal(level: Level): Game {
  const pictures = NAMES.slice(0, SIZES[level].pairs);
  return { cards: [...pictures, ...pictures], found: [], open: [], moves: 0 };
}

function shuffleCards(level: Level): Game {
  const pictures = shuffled(NAMES).slice(0, SIZES[level].pairs);
  return { ...deal(level), cards: shuffled([...pictures, ...pictures]) };
}

export default function MemoryGame() {
  const t = useTranslations("Tools");
  const [level, setLevel] = useState<Level>("easy");
  const [game, setGame] = useState(() => deal("easy"));
  const [isDone, setIsDone] = useState(false);
  const { cards, found, moves, open } = game;
  const isComplete = found.length === cards.length;
  const { resetSeconds, seconds } = useSeconds(
    !isComplete && moves + open.length > 0,
  );
  const { best, report } = useBest(`memory.${level}`, "least");
  const grid = useRef<HTMLUListElement>(null);

  const restart = (next = level) => {
    setLevel(next);
    setGame(shuffleCards(next));
    setIsDone(false);
    resetSeconds();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: Shuffled once, as soon as there is a browser.
  useEffect(() => restart(), []);

  useEffect(() => {
    if (open.length < 2) return;
    const timeout = window.setTimeout(
      () => setGame((before) => ({ ...before, open: [] })),
      LOOK_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [open]);

  useEffect(() => {
    if (!isComplete) return;
    report(moves);
    const timeout = window.setTimeout(() => setIsDone(true), END_MS);
    return () => window.clearTimeout(timeout);
  }, [isComplete, moves, report]);

  const turn = (index: number) => {
    if (found.includes(index) || open.includes(index)) return;
    // A third card closes the two before it at once.
    if (open.length !== 1) {
      setGame({ ...game, open: [index] });
      return;
    }
    const isPair = cards[open[0]] === cards[index];
    setGame({
      ...game,
      moves: moves + 1,
      ...(isPair
        ? { found: [...found, open[0], index], open: [] }
        : { open: [open[0], index] }),
    });
  };

  return (
    <>
      <ToolStage>
        <ul ref={grid} className={cn("grid gap-1.5", SIZES[level].grid)}>
          {cards.map((picture, index) => {
            const { color, Icon } = PICTURES[picture];
            const isFound = found.includes(index);
            const isOpen = isFound || open.includes(index);
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: A card is its place on the table.
              <li key={index} className="aspect-square">
                <button
                  type="button"
                  aria-label={
                    isOpen
                      ? t("memory.open", {
                          number: index + 1,
                          picture: t(`memory.pictures.${picture}`),
                        })
                      : t("memory.covered", { number: index + 1 })
                  }
                  aria-disabled={isOpen}
                  onClick={() => turn(index)}
                  className={cn(
                    "block size-full rounded-xl perspective-midrange",
                    !isOpen && "cursor-pointer",
                  )}
                >
                  <span
                    className={cn(
                      "relative block size-full transition-transform duration-300 ease-out transform-3d motion-reduce:transition-none",
                      isOpen && "transform-[rotateY(180deg)]",
                    )}
                  >
                    <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-primary text-primary-foreground/35 transition-colors backface-hidden hover:bg-primary/88 dark:bg-selected dark:text-selected-foreground/35 dark:hover:bg-selected/80">
                      <Kestrel className="size-[46%]" />
                    </span>
                    <span
                      className={cn(
                        "absolute inset-0 flex transform-[rotateY(180deg)] items-center justify-center rounded-xl bg-muted transition-colors duration-300 backface-hidden",
                        isFound && "bg-selected dark:bg-accent",
                      )}
                    >
                      {isOpen ? (
                        <Icon
                          className={cn("size-[52%]", color)}
                          strokeWidth={1.75}
                        />
                      ) : null}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {isDone ? (
          <GameNote
            takesFocus
            title={t("memory.done")}
            action={t("games.again")}
            onAction={() => {
              restart();
              grid.current?.querySelector("button")?.focus();
            }}
          >
            {t("memory.result", { moves, time: formatDuration(seconds) })}
            {best === undefined ? null : (
              <> · {t("games.best", { result: best })}</>
            )}
          </GameNote>
        ) : null}
      </ToolStage>
      <GameBar onRestart={() => restart()}>
        <LevelSelect levels={LEVELS} value={level} onChange={restart} />
        <GameFact icon={<Timer />} label={t("games.time")}>
          {formatDuration(seconds)}
        </GameFact>
        <GameFact icon={<MousePointerClick />} label={t("memory.moves")}>
          {moves}
        </GameFact>
        {best === undefined ? null : (
          <GameFact icon={<Trophy />} label={t("games.bestLabel")}>
            {best}
          </GameFact>
        )}
      </GameBar>
    </>
  );
}
