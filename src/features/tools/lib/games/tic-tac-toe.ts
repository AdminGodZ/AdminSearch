import type { Draw } from "../random.ts";

export type Mark = "x" | "o";
/** Nine cells, row by row. */
export type Board = readonly (Mark | undefined)[];
export type Opponent = "easy" | "medium" | "impossible" | "friend";

export const OPPONENTS = ["easy", "medium", "impossible", "friend"] as const;
export const EMPTY_BOARD: Board = Array(9).fill(undefined);

const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function otherMark(mark: Mark): Mark {
  return mark === "x" ? "o" : "x";
}

/** Whose turn it is. X always begins. */
export function nextMark(board: Board): Mark {
  return board.filter(Boolean).length % 2 ? "o" : "x";
}

export function freeCells(board: Board) {
  return board.flatMap((mark, cell) => (mark ? [] : [cell]));
}

/** The three cells that decided the game. */
export function winningLine(board: Board) {
  return LINES.find(
    ([a, b, c]) => board[a] && board[a] === board[b] && board[a] === board[c],
  );
}

export function placeMark(board: Board, cell: number): Board {
  return board.with(cell, nextMark(board));
}

/** How good a position is for the side to move, sooner wins being better. */
function rate(board: Board): number {
  const free = freeCells(board);
  if (winningLine(board)) return -1 - free.length;
  if (!free.length) return 0;
  return Math.max(...free.map((cell) => -rate(placeMark(board, cell))));
}

function perfectCells(board: Board) {
  const free = freeCells(board);
  // All first moves lead to a draw, and rating them takes the longest.
  if (free.length === 9) return free;
  const rated = free.map((cell) => ({
    cell,
    rating: -rate(placeMark(board, cell)),
  }));
  const best = Math.max(...rated.map(({ rating }) => rating));
  return rated.flatMap(({ cell, rating }) => (rating === best ? [cell] : []));
}

/** A cell that wins at once, or that the other side would win with. */
function urgentCells(board: Board) {
  const mark = nextMark(board);
  for (const side of [mark, otherMark(mark)]) {
    const cells = freeCells(board).filter((cell) =>
      winningLine(board.with(cell, side)),
    );
    if (cells.length) return cells;
  }
  return freeCells(board);
}

/** Where the computer goes next. */
export function chooseCell(
  board: Board,
  opponent: Exclude<Opponent, "friend">,
  draw: Draw,
) {
  const cells = {
    easy: freeCells,
    medium: urgentCells,
    impossible: perfectCells,
  }[opponent](board);
  return cells[draw(cells.length)];
}
