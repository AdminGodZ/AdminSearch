import { type Draw, shuffled } from "../random.ts";

export type TileSize = {
  columns: number;
  rows: number;
  tiles: number;
  colors: number;
};
/** The number of a color, or nothing. */
export type TileBoard = {
  columns: number;
  rows: number;
  cells: readonly (number | undefined)[];
};

export const TILE_SIZES: Record<
  "easy" | "medium" | "hard",
  { wide: TileSize; narrow: TileSize }
> = {
  easy: {
    wide: { columns: 12, rows: 9, tiles: 60, colors: 5 },
    narrow: { columns: 9, rows: 12, tiles: 60, colors: 5 },
  },
  medium: {
    wide: { columns: 17, rows: 12, tiles: 120, colors: 7 },
    narrow: { columns: 11, rows: 16, tiles: 102, colors: 7 },
  },
  hard: {
    wide: { columns: 23, rows: 15, tiles: 200, colors: 9 },
    narrow: { columns: 12, rows: 20, tiles: 140, colors: 9 },
  },
};
export const TILE_SECONDS = 120;
/** What a click costs that finds nothing. */
export const TILE_PENALTY = 10;

const WAYS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export function newTileBoard(
  { colors, columns, rows, tiles }: TileSize,
  draw?: Draw,
): TileBoard {
  const cells = Array.from({ length: columns * rows }, (_, index) =>
    // Two of a kind each time, so that there is an end for all of them.
    index < tiles ? Math.floor(index / 2) % colors : undefined,
  );
  return { columns, rows, cells: shuffled(cells, draw) };
}

/** The closest tile in each of the four directions. */
function tilesFrom({ cells, columns, rows }: TileBoard, index: number) {
  return WAYS.flatMap(([stepX, stepY]) => {
    let x = (index % columns) + stepX;
    let y = Math.floor(index / columns) + stepY;
    while (x >= 0 && y >= 0 && x < columns && y < rows) {
      const cell = y * columns + x;
      const color = cells[cell];
      if (color !== undefined) return [{ cell, color }];
      x += stepX;
      y += stepY;
    }
    return [];
  });
}

/** The tiles that go away with a click on an empty cell. */
export function matchingTiles(board: TileBoard, index: number) {
  if (board.cells[index] !== undefined) return [];
  const found = tilesFrom(board, index);
  return found
    .filter(
      ({ color }) => found.filter((other) => other.color === color).length > 1,
    )
    .map(({ cell }) => cell);
}

export function removeTiles(
  board: TileBoard,
  tiles: readonly number[],
): TileBoard {
  return {
    ...board,
    cells: board.cells.map((color, cell) =>
      tiles.includes(cell) ? undefined : color,
    ),
  };
}

/** Whether there is still a cell to click. */
export function hasTileMoves(board: TileBoard) {
  return board.cells.some(
    (color, cell) =>
      color === undefined && matchingTiles(board, cell).length > 0,
  );
}
