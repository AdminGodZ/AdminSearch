"use client";

import { Blocks, Heart, Pause, Play, Trophy } from "lucide-react";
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
import { isTyping } from "@/features/tools/components/games/is-typing";
import { useBest } from "@/features/tools/components/games/use-best";
import { ToolStage } from "@/features/tools/components/tool-stage";
import {
  BALL_RADIUS,
  BREAKER_HEIGHT,
  BREAKER_LEVELS,
  BREAKER_WIDTH,
  BRICK_HEIGHT,
  BRICK_WIDTH,
  type BreakerGame,
  type Brick,
  launchBall,
  movePaddle,
  newBreakerGame,
  PADDLE_HEIGHT,
  PADDLE_TOP,
  stepBreaker,
} from "@/features/tools/lib/games/block-breaker";
import { randomInteger } from "@/features/tools/lib/random";
import { cn } from "@/lib/utils";

/** Enough time to see where the paddle is. */
const SERVE_MS = 900;
const MAX_FRAME_MS = 60;
/** How far the arrow keys move the paddle in one second. */
const KEY_SPEED = 95;
/** Between two bricks. */
const GAP = 0.45;

const ROW_COLORS = [
  "fill-foreground/70",
  "fill-foreground/58",
  "fill-foreground/46",
  "fill-foreground/34",
  "fill-foreground/22",
];

type Status = "ready" | "playing" | "paused" | "over";
type Shown = Pick<BreakerGame, "bricks" | "level" | "lives" | "score">;

const LEFT = new Set(["ArrowLeft", "KeyA"]);
const RIGHT = new Set(["ArrowRight", "KeyD"]);

function Wall({ bricks }: { bricks: readonly Brick[] }) {
  return bricks.map(({ hits, row, x, y }) => (
    <rect
      key={`${x} ${y}`}
      x={x + GAP}
      y={y + GAP}
      width={BRICK_WIDTH - 2 * GAP}
      height={BRICK_HEIGHT - 2 * GAP}
      rx="0.9"
      className={cn(
        "transition-[fill] duration-150",
        // Hard ones are solid until the first hit.
        hits > 1 ? "fill-foreground" : ROW_COLORS[row],
      )}
    />
  ));
}

export default function BlockBreakerGame() {
  const t = useTranslations("Tools");
  const [difficulty, setDifficulty] = useState<Level>("medium");
  const [status, setStatus] = useState<Status>("ready");
  const [shown, setShown] = useState<Shown>(() => newBreakerGame("medium"));
  const { best, report } = useBest(`blockBreaker.${difficulty}`, "most");

  /** It moves in every picture, which is too often for React. */
  const game = useRef<BreakerGame>(undefined);
  game.current ??= newBreakerGame("medium");
  const ball = useRef<SVGCircleElement>(null);
  const paddle = useRef<SVGRectElement>(null);
  const field = useRef<SVGSVGElement>(null);
  const keys = useRef(new Set<string>());
  const width = BREAKER_LEVELS[difficulty].paddle;

  const show = () => {
    const current = game.current;
    if (!current) return;
    ball.current?.setAttribute("cx", current.ball.x.toFixed(2));
    ball.current?.setAttribute("cy", current.ball.y.toFixed(2));
    const half = BREAKER_LEVELS[current.difficulty].paddle / 2;
    paddle.current?.setAttribute("x", (current.paddle - half).toFixed(2));
    // Only when one of them has changed.
    setShown((before) =>
      before.bricks === current.bricks && before.lives === current.lives
        ? before
        : current,
    );
  };

  const start = (next = difficulty, nextStatus: Status = "playing") => {
    game.current = newBreakerGame(next);
    setDifficulty(next);
    setStatus(nextStatus);
    show();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: `show` only uses refs.
  useEffect(() => {
    if (status !== "playing") return;
    let before = performance.now();
    let served = 0;
    let frame = requestAnimationFrame(function move(now) {
      const passed = Math.min(now - before, MAX_FRAME_MS);
      before = now;
      let current = game.current as BreakerGame;
      const direction =
        ([...keys.current].some((key) => RIGHT.has(key)) ? 1 : 0) -
        ([...keys.current].some((key) => LEFT.has(key)) ? 1 : 0);
      if (direction)
        current = movePaddle(
          current,
          current.paddle + (direction * KEY_SPEED * passed) / 1000,
        );
      if (current.isServing) {
        served += passed;
        if (served >= SERVE_MS)
          current = launchBall(current, randomInteger(-35, 35));
      } else {
        served = 0;
        current = stepBreaker(current, passed / 1000);
      }
      game.current = current;
      show();
      if (current.isOver) {
        report(current.score);
        setStatus("over");
      } else frame = requestAnimationFrame(move);
    });
    return () => cancelAnimationFrame(frame);
  }, [report, status]);

  useEffect(() => {
    if (status !== "playing" && status !== "paused") return;
    const pressed = keys.current;
    const press = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTyping(event.target)) return;
      if (LEFT.has(event.code) || RIGHT.has(event.code)) {
        event.preventDefault();
        pressed.add(event.code);
        setStatus("playing");
      } else if (event.code === "Space" || event.code === "KeyP") {
        event.preventDefault();
        setStatus(status === "playing" ? "paused" : "playing");
      }
    };
    const release = (event: KeyboardEvent) => pressed.delete(event.code);
    const pause = () => {
      pressed.clear();
      setStatus("paused");
    };
    window.addEventListener("keydown", press);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", pause);
    return () => {
      window.removeEventListener("keydown", press);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", pause);
    };
  }, [status]);

  const follow = (event: PointerEvent) => {
    const area = field.current?.getBoundingClientRect();
    if (!area || !game.current) return;
    game.current = movePaddle(
      game.current,
      ((event.clientX - area.left) / area.width) * BREAKER_WIDTH,
    );
  };

  const first = newBreakerGame(difficulty);
  const isPlaying = status === "playing";

  return (
    <>
      <ToolStage>
        <div
          className={cn(isPlaying && "cursor-none touch-none")}
          onPointerDown={isPlaying ? follow : undefined}
          onPointerMove={isPlaying ? follow : undefined}
        >
          <svg
            ref={field}
            role="img"
            aria-label={t("blockBreaker.field")}
            viewBox={`0 0 ${BREAKER_WIDTH} ${BREAKER_HEIGHT}`}
            className="block w-full rounded-xl bg-muted"
          >
            <Wall bricks={shown.bricks} />
            <rect
              ref={paddle}
              x={first.paddle - width / 2}
              y={PADDLE_TOP}
              width={width}
              height={PADDLE_HEIGHT}
              rx={PADDLE_HEIGHT / 2}
              className="fill-primary"
            />
            <circle
              ref={ball}
              cx={first.ball.x}
              cy={first.ball.y}
              r={BALL_RADIUS}
              className="fill-foreground"
            />
          </svg>
        </div>
        {status === "ready" ? (
          <GameNote action={t("games.play")} onAction={() => start()}>
            <span className="pointer-coarse:hidden">
              {t("blockBreaker.keys")}
            </span>
            <span className="hidden pointer-coarse:inline">
              {t("blockBreaker.swipe")}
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
            title={t("games.over")}
            action={t("games.again")}
            onAction={() => start()}
          >
            {t("games.score", { score: shown.score })}
            {best === undefined ? null : (
              <> · {t("games.best", { result: best })}</>
            )}
          </GameNote>
        ) : null}
      </ToolStage>
      <GameBar onRestart={() => start()}>
        <LevelSelect
          levels={LEVELS}
          value={difficulty}
          onChange={(next) => start(next, "ready")}
        />
        <GameFact
          icon={<Heart className="fill-current text-foreground" />}
          label={t("blockBreaker.lives")}
        >
          {shown.lives}
        </GameFact>
        <GameFact icon={<Blocks />} label={t("games.scoreLabel")}>
          {shown.score}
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
