import type { Draw } from "../random.ts";

export type Direction = "up" | "down" | "left" | "right";
export type Spot = readonly [x: number, y: number];

export const SNAKE_COLUMNS = 17;
export const SNAKE_ROWS = 15;
/** How long one step takes, in milliseconds. */
export const SNAKE_STEP_MS = { easy: 190, medium: 135, hard: 90 };

const MOVES: Record<Direction, Spot> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};
/** Two quick turns, such as around a corner, are kept for the next steps. */
const MAX_TURNS = 3;

export type SnakeGame = {
  /** From the head to the tail. */
  snake: readonly Spot[];
  /** Where the tail was before the last step. */
  left: Spot;
  direction: Direction;
  turns: readonly Direction[];
  food?: Spot;
  score: number;
  isOver: boolean;
};

function isSame(a: Spot | undefined, b: Spot | undefined) {
  return a !== undefined && b !== undefined && a[0] === b[0] && a[1] === b[1];
}

function placeFood(snake: readonly Spot[], draw: Draw): Spot | undefined {
  const free: Spot[] = [];
  for (let y = 0; y < SNAKE_ROWS; y += 1)
    for (let x = 0; x < SNAKE_COLUMNS; x += 1)
      if (!snake.some((spot) => isSame(spot, [x, y]))) free.push([x, y]);
  return free.length ? free[draw(free.length)] : undefined;
}

export function newSnakeGame(): SnakeGame {
  return {
    snake: [
      [4, 7],
      [3, 7],
      [2, 7],
    ],
    left: [1, 7],
    direction: "right",
    turns: [],
    food: [12, 7],
    score: 0,
    isOver: false,
  };
}

export function turnSnake(game: SnakeGame, direction: Direction): SnakeGame {
  const last = game.turns.at(-1) ?? game.direction;
  const isSideways = MOVES[last][0] !== 0;
  const wantsSideways = MOVES[direction][0] !== 0;
  // Straight on changes nothing, and it cannot turn back into itself.
  if (isSideways === wantsSideways || game.turns.length >= MAX_TURNS)
    return game;
  return { ...game, turns: [...game.turns, direction] };
}

export function stepSnake(game: SnakeGame, draw: Draw): SnakeGame {
  if (game.isOver) return game;
  const [direction = game.direction, ...turns] = game.turns;
  const [x, y] = game.snake[0];
  const head: Spot = [x + MOVES[direction][0], y + MOVES[direction][1]];
  const isEating = isSame(head, game.food);
  // The tail moves away in the same step, unless the snake grows.
  const rest = isEating ? game.snake : game.snake.slice(0, -1);
  const isOutside =
    head[0] < 0 ||
    head[1] < 0 ||
    head[0] >= SNAKE_COLUMNS ||
    head[1] >= SNAKE_ROWS;
  if (isOutside || rest.some((spot) => isSame(spot, head)))
    return { ...game, direction, turns: [], isOver: true };

  const snake = [head, ...rest];
  const food = isEating ? placeFood(snake, draw) : game.food;
  return {
    snake,
    left: game.snake[game.snake.length - 1],
    direction,
    turns,
    food,
    score: game.score + (isEating ? 1 : 0),
    // Nothing is left to eat once the snake fills the field.
    isOver: !food,
  };
}

/** Whether the snake has filled the whole field. */
export function hasWonSnake(game: SnakeGame) {
  return game.isOver && !game.food;
}

function between([ax, ay]: Spot, [bx, by]: Spot, part: number): Spot {
  return [ax + (bx - ax) * part, ay + (by - ay) * part];
}

/** The middle line of the snake, so far into its last step. */
export function snakeLine({ left, snake }: SnakeGame, part: number): Spot[] {
  const [head, neck] = snake;
  return [
    between(neck, head, part),
    ...snake.slice(1),
    between(left, snake[snake.length - 1], part),
  ];
}
