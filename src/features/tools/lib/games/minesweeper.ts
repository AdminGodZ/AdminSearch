import type { Draw } from "../random.ts";

export type Cell = {
  hasMine: boolean;
  /** How many of the cells around it have a mine. */
  near: number;
  state: "covered" | "flagged" | "open";
};
export type MineField = {
  columns: number;
  rows: number;
  mines: number;
  cells: readonly Cell[];
  status: "ready" | "playing" | "won" | "lost";
  /** The mine that was opened. */
  hit?: number;
};
export type MineSize = Pick<MineField, "columns" | "rows" | "mines">;

export const MINE_SIZES: Record<
  "easy" | "medium" | "hard",
  { wide: MineSize; narrow: MineSize }
> = {
  easy: {
    wide: { columns: 10, rows: 8, mines: 10 },
    narrow: { columns: 10, rows: 8, mines: 10 },
  },
  medium: {
    wide: { columns: 18, rows: 14, mines: 40 },
    narrow: { columns: 11, rows: 20, mines: 35 },
  },
  hard: {
    wide: { columns: 24, rows: 20, mines: 99 },
    narrow: { columns: 11, rows: 30, mines: 68 },
  },
};

export function newMineField(size: MineSize): MineField {
  return {
    ...size,
    cells: Array.from({ length: size.columns * size.rows }, () => ({
      hasMine: false,
      near: 0,
      state: "covered" as const,
    })),
    status: "ready",
  };
}

/** Up to eight cells that touch one. */
export function cellsAround(
  { columns, rows }: Pick<MineField, "columns" | "rows">,
  index: number,
) {
  const column = index % columns;
  const row = Math.floor(index / columns);
  const around: number[] = [];
  for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y += 1)
    for (
      let x = Math.max(0, column - 1);
      x <= Math.min(columns - 1, column + 1);
      x += 1
    )
      if (x !== column || y !== row) around.push(y * columns + x);
  return around;
}

/** The mines are only laid after the first click, and never near it. */
function layMines(field: MineField, first: number, draw: Draw): MineField {
  const safe = new Set([first, ...cellsAround(field, first)]);
  const places = field.cells.flatMap((_, index) =>
    safe.has(index) ? [] : [index],
  );
  const mines = new Set<number>();
  while (mines.size < field.mines)
    mines.add(places.splice(draw(places.length), 1)[0]);
  return {
    ...field,
    status: "playing",
    cells: field.cells.map((cell, index) => ({
      ...cell,
      hasMine: mines.has(index),
      near: cellsAround(field, index).filter((near) => mines.has(near)).length,
    })),
  };
}

function isOver({ status }: MineField) {
  return status === "won" || status === "lost";
}

/** Opens cells, and everything around those that touch no mine. */
function openAll(field: MineField, indexes: number[]): MineField {
  const cells = [...field.cells];
  const waiting = [...indexes];
  let hit: number | undefined;
  while (waiting.length) {
    const index = waiting.pop() as number;
    const cell = cells[index];
    if (cell.state !== "covered") continue;
    cells[index] = { ...cell, state: "open" };
    if (cell.hasMine) hit = index;
    else if (!cell.near) waiting.push(...cellsAround(field, index));
  }
  if (hit !== undefined) return { ...field, cells, status: "lost", hit };
  const isWon = cells.every(
    ({ hasMine, state }) => hasMine || state === "open",
  );
  return {
    ...field,
    // The mines that are left are known now.
    cells: isWon
      ? cells.map((cell) =>
          cell.hasMine ? { ...cell, state: "flagged" } : cell,
        )
      : cells,
    status: isWon ? "won" : "playing",
  };
}

export function openCell(
  field: MineField,
  index: number,
  draw: Draw,
): MineField {
  if (isOver(field) || field.cells[index].state === "flagged") return field;
  if (field.cells[index].state === "open") return openAround(field, index);
  return openAll(
    field.status === "ready" ? layMines(field, index, draw) : field,
    [index],
  );
}

/** Once all mines around a number have flags, the rest opens in one go. */
function openAround(field: MineField, index: number): MineField {
  const around = cellsAround(field, index);
  const flags = around.filter((near) => field.cells[near].state === "flagged");
  const { near } = field.cells[index];
  return near && flags.length === near ? openAll(field, around) : field;
}

export function toggleFlag(field: MineField, index: number): MineField {
  const cell = field.cells[index];
  if (isOver(field) || cell.state === "open") return field;
  return {
    ...field,
    cells: field.cells.with(index, {
      ...cell,
      state: cell.state === "flagged" ? "covered" : "flagged",
    }),
  };
}

/** How many mines have no flag yet; below 0 with too many flags. */
export function minesLeft(field: MineField) {
  return (
    field.mines - field.cells.filter(({ state }) => state === "flagged").length
  );
}
