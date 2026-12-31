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

/** As many as most screens show at once. */
const RESULTS_ON_SCREEN = 5;

/**
 * Where a card goes that arrives when the results are already being read. One
 * that does not answer the search must not push them away.
 */
export function placeLateCard(card: AnswerCard): AnswerCard {
  return card.kind === "questions"
    ? { ...card, after: Math.max(card.after ?? 0, RESULTS_ON_SCREEN) }
    : card;
}
