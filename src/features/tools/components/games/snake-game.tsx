"use client";

import { Pause, Play, Trophy } from "lucide-react";
import { useTranslations } from "next-intl";
import { type PointerEvent, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  GameBar,
  GameFact,
  GameNote,
  LEVELS,
  type Level,
  LevelSelect,
} from "@/features/tools/components/games/game-parts";
import { useBest } from "@/features/tools/components/games/use-best";
import { ToolStage } from "@/features/tools/components/tool-stage";
import {
  type Direction,
  hasWonSnake,
  newSnakeGame,
  SNAKE_COLUMNS,
  SNAKE_ROWS,
  SNAKE_STEP_MS,
  type SnakeGame as Snake,
  snakeLine,
  stepSnake,
  turnSnake,
} from "@/features/tools/lib/games/snake";
import { isMotionReduced } from "@/features/tools/lib/motion";
import { draw } from "@/features/tools/lib/random";

const KEYS: Record<string, Direction> = {
  ArrowUp: "up",
  KeyW: "up",
  ArrowDown: "down",
  KeyS: "down",
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
};
const TURNED: Record<Direction, number> = {
  right: 0,
  down: 90,
  left: 180,
  up: 270,
};
/** How far a finger has to move for a turn, in pixels. */
const SWIPE = 22;
/** After a pause of the browser, the snake does not catch up. */
const MAX_FRAME_MS = 250;

type Status = "ready" | "playing" | "paused" | "over";

function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    target.closest("input, textarea, [contenteditable]") !== null
  );
}

export default function SnakeGame() {
  const t = useTranslations("Tools");
  const [level, setLevel] = useState<Level>("medium");
  const [status, setStatus] = useState<Status>("ready");
  const [score, setScore] = useState(0);
  const { best, report } = useBest(`snake.${level}`, "most");

  /** It moves in every picture, which is too often for React. */
  const game = useRef<Snake>(undefined);
  game.current ??= newSnakeGame();
  const line = useRef<SVGPathElement>(null);
  const head = useRef<SVGGElement>(null);
  const food = useRef<SVGGElement>(null);
  const swipe = useRef<{ x: number; y: number }>(undefined);

  const show = (part: number) => {
    const current = game.current;
    if (!current) return;
    const spots = snakeLine(current, isMotionReduced() ? 1 : part);
    line.current?.setAttribute("d", pathOf(spots));
    head.current?.setAttribute(
      "transform",
      headAt(spots[0], current.direction),
    );
    if (current.food)
      food.current?.setAttribute(
        "transform",
        `translate(${current.food[0]} ${current.food[1]})`,
      );
    else food.current?.setAttribute("visibility", "hidden");
  };

  const start = (nextLevel = level) => {
    game.current = newSnakeGame();
    food.current?.removeAttribute("visibility");
    show(1);
    setLevel(nextLevel);
    setScore(0);
    setStatus("playing");
  };
  const reset = (nextLevel: Level) => {
    start(nextLevel);
    setStatus("ready");
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: `show` only uses refs.
  useEffect(() => {
    if (status !== "playing") return;
    const stepMs = SNAKE_STEP_MS[level];
    let passed = 0;
    let before = performance.now();
    let frame = requestAnimationFrame(function move(now) {
      passed += Math.min(now - before, MAX_FRAME_MS);
      before = now;
      let current = game.current as Snake;
      while (passed >= stepMs && !current.isOver) {
        passed -= stepMs;
        current = stepSnake(current, draw);
      }
      game.current = current;
      setScore(current.score);
      show(current.isOver ? 1 : passed / stepMs);
      if (current.isOver) {
        report(current.score);
        setStatus("over");
      } else frame = requestAnimationFrame(move);
    });
    return () => cancelAnimationFrame(frame);
  }, [level, report, status]);

  useEffect(() => {
    if (status !== "playing" && status !== "paused") return;
    const press = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTyping(event.target)) return;
      const direction = KEYS[event.code];
      if (direction && game.current) {
        event.preventDefault();
        game.current = turnSnake(game.current, direction);
        setStatus("playing");
      } else if (event.code === "Space" || event.code === "KeyP") {
        event.preventDefault();
        setStatus(status === "playing" ? "paused" : "playing");
      }
    };
    const pause = () => setStatus("paused");
    window.addEventListener("keydown", press);
    window.addEventListener("blur", pause);
    return () => {
      window.removeEventListener("keydown", press);
      window.removeEventListener("blur", pause);
    };
  }, [status]);

  const follow = (event: PointerEvent) => {
    const from = swipe.current;
    if (!from || !game.current) return;
    const x = event.clientX - from.x;
    const y = event.clientY - from.y;
    if (Math.max(Math.abs(x), Math.abs(y)) < SWIPE) return;
    const direction =
      Math.abs(x) > Math.abs(y)
        ? x > 0
          ? "right"
          : "left"
        : y > 0
          ? "down"
          : "up";
    game.current = turnSnake(game.current, direction);
    // The finger can go on to the next turn without leaving the screen.
    swipe.current = { x: event.clientX, y: event.clientY };
  };

  const first = snakeLine(newSnakeGame(), 1);
  const isPlaying = status === "playing";

  return (
    <>
      <ToolStage>
        <div
          className={isPlaying ? "touch-none" : undefined}
          onPointerDown={(event) => {
            swipe.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerMove={isPlaying ? follow : undefined}
          onPointerUp={() => {
            swipe.current = undefined;
          }}
        >
          <svg
            role="img"
            aria-label={t("snake.field")}
            viewBox={`-0.5 -0.5 ${SNAKE_COLUMNS} ${SNAKE_ROWS}`}
            className="mx-auto block max-h-[70svh] w-full rounded-xl bg-muted"
          >
            <path d={CHECKS} className="fill-hover opacity-60" />
            <g ref={food} transform="translate(12 7)">
              <path
                d="M0 -0.22C0.02 -0.4 0.12 -0.48 0.26 -0.5"
                fill="none"
                strokeWidth="0.09"
                strokeLinecap="round"
                className="stroke-rise"
              />
              <circle cy="0.06" r="0.34" className="fill-brand" />
            </g>
            <path
              ref={line}
              d={pathOf(first)}
              fill="none"
              strokeWidth="0.72"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="stroke-primary"
            />
            <g ref={head} transform={headAt(first[0], "right")}>
              <circle r="0.44" className="fill-primary" />
              {[-0.2, 0.2].map((y) => (
                <g key={y}>
                  <circle cx="0.1" cy={y} r="0.13" className="fill-raised" />
                  <circle
                    cx="0.15"
                    cy={y}
                    r="0.065"
                    className="fill-foreground"
                  />
                </g>
              ))}
            </g>
          </svg>
        </div>
        {status === "ready" ? (
          <GameNote action={t("games.play")} onAction={() => start()}>
            <span className="pointer-coarse:hidden">{t("snake.keys")}</span>
            <span className="hidden pointer-coarse:inline">
              {t("snake.swipe")}
            </span>
          </GameNote>
        ) : status === "paused" ? (
          <GameNote
            takesFocus
            title={t("games.paused")}
            action={t("resume")}
            onAction={() => setStatus("playing")}
          />
        ) : status === "over" ? (
          <GameNote
            takesFocus
            title={
              game.current && hasWonSnake(game.current)
                ? t("games.won")
                : t("games.over")
            }
            action={t("games.again")}
            onAction={() => start()}
          >
            {t("games.score", { score })}
            {best === undefined ? null : (
              <> · {t("games.best", { result: best })}</>
            )}
          </GameNote>
        ) : null}
      </ToolStage>
      <GameBar onRestart={() => start()}>
        <LevelSelect levels={LEVELS} value={level} onChange={reset} />
        <GameFact
          icon={<span className="size-3 rounded-full bg-brand" />}
          label={t("games.scoreLabel")}
        >
          {score}
        </GameFact>
        {best === undefined ? null : (
          <GameFact icon={<Trophy />} label={t("games.bestLabel")}>
            {best}
          </GameFact>
        )}
        {isPlaying || status === "paused" ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={isPlaying ? t("pause") : t("resume")}
            title={isPlaying ? t("pause") : t("resume")}
            onClick={() => setStatus(isPlaying ? "paused" : "playing")}
            className="ml-auto size-9 [&+button]:ml-0"
          >
            {isPlaying ? (
              <Pause className="size-4.5" strokeWidth={1.75} />
            ) : (
              <Play className="size-4.5" strokeWidth={1.75} />
            )}
          </Button>
        ) : null}
      </GameBar>
    </>
  );
}

function pathOf(spots: readonly (readonly [number, number])[]) {
  return `M${spots.map(([x, y]) => `${x.toFixed(3)} ${y.toFixed(3)}`).join("L")}`;
}

function headAt([x, y]: readonly [number, number], direction: Direction) {
  return `translate(${x.toFixed(3)} ${y.toFixed(3)}) rotate(${TURNED[direction]})`;
}

/** Every second cell a bit darker, which makes the way easier to see. */
const CHECKS = Array.from(
  { length: SNAKE_COLUMNS * SNAKE_ROWS },
  (_, index) => index,
)
  .filter((index) => index % 2)
  .map(
    (index) =>
      `M${(index % SNAKE_COLUMNS) - 0.5} ${Math.floor(index / SNAKE_COLUMNS) - 0.5}h1v1h-1z`,
  )
  .join("");
