/**
 * Splits "100 cm = 1 m" and "Europe/Berlin · 14:05" into what was asked and
 * what came out. Other answers are only a result.
 */
export function splitAnswer(answer: string) {
  for (const separator of [" = ", " · "]) {
    const index = answer.lastIndexOf(separator);

    if (index > 0) {
      return {
        question: answer.slice(0, index),
        result: answer.slice(index + separator.length),
      };
    }
  }

  return { question: undefined, result: answer };
}
