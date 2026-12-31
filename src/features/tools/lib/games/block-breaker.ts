/** The field is 100 wide, and everything is measured in that. */
export const BREAKER_WIDTH = 100;
export const BREAKER_HEIGHT = 74;
export const BALL_RADIUS = 1.4;
export const PADDLE_TOP = 69;
export const PADDLE_HEIGHT = 2.2;
export const BRICK_WIDTH = 10;
export const BRICK_HEIGHT = 4.6;
const BRICKS_TOP = 8;
const LIVES = 3;
/** Straight up, or up to so many degrees to a side. */
const MAX_ANGLE = 62;
/** Without going up or down at least so much, a ball would take forever. */
const MIN_RISE = 0.22;
/** Every touch of the paddle makes the ball a bit faster, up to a limit. */
const FASTER = 1.012;
const MAX_FASTER = 1.45;
/** Each level is faster than the one before. */
const LEVEL_FASTER = 1.06;

export const BREAKER_LEVELS = {
  easy: { speed: 44, paddle: 21 },
  medium: { speed: 57, paddle: 17 },
  hard: { speed: 72, paddle: 13 },
};
type Difficulty = keyof typeof BREAKER_LEVELS;

/** How often a brick has to be hit; a dot is a gap. */
const WALLS = [
  ["1111111111", "1111111111", "1111111111", "1111111111"],
  ["2.1.22.1.2", ".1.1111.1.", "1.111111.1", ".1.1111.1.", "1.1.11.1.1"],
  ["....22....", "...1111...", "..111111..", ".11111111.", "2222222222"],
  ["2222222222", "1111..1111", "11..22..11", "1111..1111", "2222222222"],
  ["1.1.1.1.1.", ".2.2.2.2.2", "1.1.1.1.1.", ".2.2.2.2.2", "1.1.1.1.1."],
];

export type Brick = { x: number; y: number; row: number; hits: number };
export type BreakerGame = {
  difficulty: Difficulty;
  /** Counts from 1. */
  level: number;
  lives: number;
  score: number;
  /** Still lies on the paddle. */
  isServing: boolean;
  /** The middle of the ball, and where it goes in one second. */
  ball: { x: number; y: number; vx: number; vy: number };
  faster: number;
  /** The middle of the paddle. */
  paddle: number;
  bricks: readonly Brick[];
  isOver: boolean;
};

function buildWall(level: number): Brick[] {
  return WALLS[(level - 1) % WALLS.length].flatMap((line, row) =>
    [...line].flatMap((hits, column) =>
      hits === "."
        ? []
        : [
            {
              x: column * BRICK_WIDTH,
              y: BRICKS_TOP + row * BRICK_HEIGHT,
              row,
              hits: Number(hits),
            },
          ],
    ),
  );
}

/** The ball back on the paddle. */
function serve(game: BreakerGame): BreakerGame {
  return {
    ...game,
    isServing: true,
    faster: 1,
    ball: {
      x: game.paddle,
      y: PADDLE_TOP - BALL_RADIUS,
      vx: 0,
      vy: 0,
    },
  };
}

export function newBreakerGame(difficulty: Difficulty): BreakerGame {
  return serve({
    difficulty,
    level: 1,
    lives: LIVES,
    score: 0,
    isServing: true,
    ball: { x: 0, y: 0, vx: 0, vy: 0 },
    faster: 1,
    paddle: BREAKER_WIDTH / 2,
    bricks: buildWall(1),
    isOver: false,
  });
}

function speedOf({ difficulty, faster, level }: BreakerGame) {
  return (
    BREAKER_LEVELS[difficulty].speed * faster * LEVEL_FASTER ** (level - 1)
  );
}

function shoot(game: BreakerGame, angle: number) {
  const radians = (angle * Math.PI) / 180;
  const speed = speedOf(game);
  return { vx: Math.sin(radians) * speed, vy: -Math.cos(radians) * speed };
}

export function launchBall(game: BreakerGame, angle: number): BreakerGame {
  if (!game.isServing || game.isOver) return game;
  return {
    ...game,
    isServing: false,
    ball: { ...game.ball, ...shoot(game, angle) },
  };
}

export function movePaddle(game: BreakerGame, x: number): BreakerGame {
  const half = BREAKER_LEVELS[game.difficulty].paddle / 2;
  const paddle = Math.min(Math.max(x, half), BREAKER_WIDTH - half);
  return {
    ...game,
    paddle,
    ball: game.isServing ? { ...game.ball, x: paddle } : game.ball,
  };
}

function clamp(value: number, from: number, to: number) {
  return Math.min(Math.max(value, from), to);
}

/** Such a short way that the ball cannot jump over anything. */
function moveBall(game: BreakerGame, seconds: number): BreakerGame {
  let { vx, vy } = game.ball;
  let x = game.ball.x + vx * seconds;
  let y = game.ball.y + vy * seconds;

  if (x < BALL_RADIUS) {
    x = BALL_RADIUS;
    vx = Math.abs(vx);
  } else if (x > BREAKER_WIDTH - BALL_RADIUS) {
    x = BREAKER_WIDTH - BALL_RADIUS;
    vx = -Math.abs(vx);
  }
  if (y < BALL_RADIUS) {
    y = BALL_RADIUS;
    vy = Math.abs(vy);
  }

  const half = BREAKER_LEVELS[game.difficulty].paddle / 2;
  const isAtPaddle =
    vy > 0 &&
    y + BALL_RADIUS >= PADDLE_TOP &&
    y < PADDLE_TOP + PADDLE_HEIGHT &&
    Math.abs(x - game.paddle) <= half + BALL_RADIUS;
  if (isAtPaddle) {
    const faster = Math.min(game.faster * FASTER, MAX_FASTER);
    const next = { ...game, faster };
    // Where it hits the paddle decides where it goes.
    const angle = clamp((x - game.paddle) / half, -1, 1) * MAX_ANGLE;
    return {
      ...next,
      ball: { x, y: PADDLE_TOP - BALL_RADIUS, ...shoot(next, angle) },
    };
  }

  if (y > BREAKER_HEIGHT + BALL_RADIUS * 2) {
    const lives = game.lives - 1;
    return lives > 0
      ? serve({ ...game, lives })
      : { ...game, lives, isOver: true, ball: { x, y, vx, vy } };
  }

  for (const [index, brick] of game.bricks.entries()) {
    const beside = x - clamp(x, brick.x, brick.x + BRICK_WIDTH);
    const above = y - clamp(y, brick.y, brick.y + BRICK_HEIGHT);
    if (Math.hypot(beside, above) >= BALL_RADIUS) continue;
    // Away from the side that it touched.
    if (Math.abs(above) >= Math.abs(beside))
      vy = Math.sign(above || -vy) * Math.abs(vy);
    else vx = Math.sign(beside) * Math.abs(vx);
    const speed = Math.hypot(vx, vy);
    if (Math.abs(vy) < speed * MIN_RISE) {
      vy = (Math.sign(vy) || 1) * speed * MIN_RISE;
      vx = Math.sign(vx) * Math.sqrt(speed ** 2 - vy ** 2);
    }
    const bricks =
      brick.hits > 1
        ? game.bricks.with(index, { ...brick, hits: brick.hits - 1 })
        : game.bricks.toSpliced(index, 1);
    const next = {
      ...game,
      bricks,
      score: game.score + 1,
      ball: { x, y, vx, vy },
    };
    if (bricks.length) return next;
    const level = game.level + 1;
    return serve({ ...next, level, bricks: buildWall(level) });
  }

  return { ...game, ball: { x, y, vx, vy } };
}

export function stepBreaker(game: BreakerGame, seconds: number): BreakerGame {
  let current = game;
  const way = speedOf(game) * seconds;
  const steps = Math.max(Math.ceil(way / (BALL_RADIUS / 2)), 1);
  for (let step = 0; step < steps; step += 1) {
    if (current.isServing || current.isOver) return current;
    current = moveBall(current, seconds / steps);
  }
  return current;
}
