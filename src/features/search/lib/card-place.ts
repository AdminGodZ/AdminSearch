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
