const RANGE = 2 ** 32;

/** A whole number from `from` to `to`, all equally likely. */
export function randomInteger(from: number, to: number) {
  const count = to - from + 1;
  // Without the rest that would make some numbers come up more often.
  const limit = RANGE - (RANGE % count);
  const values = new Uint32Array(1);
  do crypto.getRandomValues(values);
  while (values[0] >= limit);
  return from + (values[0] % count);
}

/** A number from 0 up to one below `count`, such as for a place in a list. */
export type Draw = (count: number) => number;

export const draw: Draw = (count) => randomInteger(0, count - 1);

export function shuffled<Item>(items: readonly Item[], drawOne: Draw = draw) {
  const rest = [...items];
  return items.map(() => rest.splice(drawOne(rest.length), 1)[0]);
}

export const SIDES = [4, 6, 8, 10, 12, 20] as const;
/** More would not fit next to each other. */
export const MAX_DICE = 24;

const DICE = /(\d{0,2})[dw](\d{1,3})/giu;

/** The sides of all dice in "2d6 + d20"; undefined if some do not exist. */
export function parseDice(text: string) {
  const dice = [...text.matchAll(DICE)].flatMap(([, count, sides]) =>
    Array<number>(count ? Number(count) : 1).fill(Number(sides)),
  );
  return dice.length > 0 &&
    dice.length <= MAX_DICE &&
    dice.every((sides) => SIDES.some((known) => known === sides))
    ? dice
    : undefined;
}
