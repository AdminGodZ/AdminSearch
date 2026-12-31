import { type Draw, shuffled } from "../random.ts";

/** 0 to 51: the ace to the king of spades, hearts, diamonds and clubs. */
export type Card = number;
export const SUITS = ["spades", "hearts", "diamonds", "clubs"] as const;
export const KING = 13;

export type Pile = {
  cards: readonly Card[];
  /** The first ones are face down. */
  closed: number;
};
export type Solitaire = {
  /** The next card is the last one, here and everywhere else. */
  stock: readonly Card[];
  waste: readonly Card[];
  /** How many cards of each suit are done. */
  done: readonly number[];
  piles: readonly Pile[];
  drawCount: 1 | 3;
};
export type Source =
  | { from: "waste" }
  | { from: "done"; suit: number }
  /** A card of a pile, with all cards on top of it. */
  | { from: "pile"; pile: number; index: number };
export type Target = { to: "done" } | { to: "pile"; pile: number };

export function suitOf(card: Card) {
  return Math.floor(card / KING);
}

/** From 1 for an ace to 13 for a king. */
export function rankOf(card: Card) {
  return (card % KING) + 1;
}

export function isRed(card: Card) {
  return suitOf(card) === 1 || suitOf(card) === 2;
}

export function dealSolitaire(drawCount: 1 | 3, draw?: Draw): Solitaire {
  const stock = shuffled(
    Array.from({ length: SUITS.length * KING }, (_, card) => card),
    draw,
  );
  const piles = Array.from({ length: 7 }, (_, pile) => ({
    cards: stock.splice(0, pile + 1),
    closed: pile,
  }));
  return { stock, waste: [], done: [0, 0, 0, 0], piles, drawCount };
}

/** Turns the next cards, or the whole waste once the stock is empty. */
export function drawCards(game: Solitaire): Solitaire {
  const { drawCount, stock, waste } = game;
  if (!stock.length) return { ...game, stock: waste.toReversed(), waste: [] };
  return {
    ...game,
    stock: stock.slice(0, -drawCount),
    waste: [...waste, ...stock.slice(-drawCount).toReversed()],
  };
}

/** The cards that would move, the lowest one first. */
export function cardsAt(game: Solitaire, source: Source): readonly Card[] {
  if (source.from === "waste") return game.waste.slice(-1);
  if (source.from === "done") {
    const rank = game.done[source.suit];
    return rank ? [source.suit * KING + rank - 1] : [];
  }
  const { cards, closed } = game.piles[source.pile];
  return source.index >= closed ? cards.slice(source.index) : [];
}

function fits(game: Solitaire, cards: readonly Card[], target: Target) {
  const [card] = cards;
  if (card === undefined) return false;
  if (target.to === "done")
    return cards.length === 1 && game.done[suitOf(card)] === rankOf(card) - 1;
  const below = game.piles[target.pile].cards.at(-1);
  if (below === undefined) return rankOf(card) === KING;
  return isRed(below) !== isRed(card) && rankOf(below) === rankOf(card) + 1;
}

function takeAway(game: Solitaire, source: Source): Solitaire {
  if (source.from === "waste")
    return { ...game, waste: game.waste.slice(0, -1) };
  if (source.from === "done")
    return {
      ...game,
      done: game.done.with(source.suit, game.done[source.suit] - 1),
    };
  const pile = game.piles[source.pile];
  const cards = pile.cards.slice(0, source.index);
  return {
    ...game,
    piles: game.piles.with(source.pile, {
      cards,
      // The card that is on top now turns around.
      closed: Math.min(pile.closed, Math.max(cards.length - 1, 0)),
    }),
  };
}

/** The game after a move; undefined if the rules do not allow it. */
export function moveCards(
  game: Solitaire,
  source: Source,
  target: Target,
): Solitaire | undefined {
  const cards = cardsAt(game, source);
  if (!fits(game, cards, target)) return;
  const rest = takeAway(game, source);
  if (target.to === "done") {
    const suit = suitOf(cards[0]);
    return { ...rest, done: rest.done.with(suit, rest.done[suit] + 1) };
  }
  const pile = rest.piles[target.pile];
  return {
    ...rest,
    piles: rest.piles.with(target.pile, {
      ...pile,
      cards: [...pile.cards, ...cards],
    }),
  };
}

/** Where a click sends cards: away for good, onto others, or to a free pile. */
export function findTarget(
  game: Solitaire,
  source: Source,
): Target | undefined {
  const cards = cardsAt(game, source);
  if (source.from !== "done" && fits(game, cards, { to: "done" }))
    return { to: "done" };
  const targets = game.piles.flatMap((pile, index) =>
    fits(game, cards, { to: "pile", pile: index })
      ? [{ to: "pile" as const, pile: index, isFree: !pile.cards.length }]
      : [],
  );
  // A king that already lies at the bottom gains nothing from moving.
  const isAtBottom = source.from === "pile" && source.index === 0;
  const best =
    targets.find(({ isFree }) => !isFree) ??
    (isAtBottom ? undefined : targets[0]);
  return best && { to: "pile", pile: best.pile };
}

export function hasWonSolitaire({ done }: Solitaire) {
  return done.every((count) => count === KING);
}

/** From here on, the rest is only work. */
export function canFinish(game: Solitaire) {
  return (
    !hasWonSolitaire(game) &&
    game.piles.every(({ closed }) => !closed) &&
    // Three at a time, some cards of the stock might never be on top.
    (game.drawCount === 1 || (!game.stock.length && !game.waste.length))
  );
}

/** The next step of that work. */
export function finishStep(game: Solitaire): Solitaire {
  const sources: Source[] = [
    { from: "waste" },
    ...game.piles.map(({ cards }, pile) => ({
      from: "pile" as const,
      pile,
      index: cards.length - 1,
    })),
  ];
  for (const source of sources) {
    const next =
      source.from === "pile" && source.index < 0
        ? undefined
        : moveCards(game, source, { to: "done" });
    if (next) return next;
  }
  return drawCards(game);
}
