import type { AnswerCard } from "../types.ts";

/** Whether a card belongs between the results instead of above them. */
export function isBetweenResults({ after }: AnswerCard) {
  return Boolean(after);
}

/**
 * The cards that come after so many results. When Google had more results
 * before a card than there are, it comes at the end.
 */
export function cardsAfter(cards: AnswerCard[], count: number, total: number) {
  return cards.filter(({ after }) => after && Math.min(after, total) === count);
}

/** What goes with a search, but does not answer it. */
const ASIDES: AnswerCard["kind"][] = [
  "clips",
  "images",
  "links",
  "news",
  "posts",
  "products",
  "questions",
  "recipes",
  "tours",
  "videos",
];

/** The least number of results from one card to an aside after it. */
const RESULTS_BETWEEN = 2;
/** As many as most screens show at once. */
const RESULTS_ON_SCREEN = 5;

type Placed = { kind: AnswerCard["kind"]; after?: number };

function isAside({ after, kind }: Placed) {
  // A cast is the answer; holidays like the one in the search are not.
  return ASIDES.includes(kind) || (kind === "gallery" && Boolean(after));
}

/**
 * Google shows some cards next to each other that would be a long way to the
 * next result here. Moves the asides down so that results stay between them.
 */
export function spreadCards<Card extends Placed>(cards: Card[]): Card[] {
  let next = 0;
  return cards
    .toSorted((one, other) => (one.after ?? 0) - (other.after ?? 0))
    .map((card) => {
      if (!card.after) return card;
      const after = isAside(card) ? Math.max(card.after, next) : card.after;
      next = Math.max(next, after + RESULTS_BETWEEN);
      return { ...card, after };
    });
}

/**
 * Where the cards go that arrive when the results are already being read. An
 * aside must not push them away.
 */
export function placeLateCards(cards: AnswerCard[]) {
  return spreadCards(
    cards.map((card) =>
      isAside(card)
        ? { ...card, after: Math.max(card.after ?? 0, RESULTS_ON_SCREEN) }
        : card,
    ),
  );
}
