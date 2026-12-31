import type {
  AiAnswer,
  Question,
  QuestionAnswer,
  SearchResponse,
  SearchResult,
} from "@/features/search/types";

/** An answer that somebody has read is kept until the page is reloaded. */
const answers = new Map<string, QuestionAnswer>();
const MAX_ANSWERS = 50;
/** So many more come with each answer, up to so many altogether. */
const MORE_QUESTIONS = 2;
const MAX_QUESTIONS = 12;

/** What a search for the question itself says about it. */
export function toQuestionAnswer({
  aiAnswer,
  cards,
  results,
}: SearchResponse): QuestionAnswer {
  return {
    aiAnswer,
    result: results.find(({ snippet }) => snippet) ?? results[0],
    questions: cards
      .flatMap((card) => (card.kind === "questions" ? card.questions : []))
      .map(({ text }) => ({ text })),
  };
}

export function hasAnswer({ aiAnswer, result }: QuestionAnswer) {
  return Boolean(aiAnswer ?? result);
}

/** A page as an answer: what it says about the question, and where. */
export function toPageAnswer(result: SearchResult): AiAnswer {
  return {
    id: result.id,
    state: "done",
    blocks: result.snippet
      ? [{ type: "paragraph", content: [{ text: result.snippet }] }]
      : [],
    sources: [result],
  };
}

/** Adds the first questions that are not there yet. */
export function addQuestions(questions: Question[], found: Question[]) {
  const known = new Set(questions.map(({ text }) => text.toLowerCase()));

  return [
    ...questions,
    ...found
      .filter(({ text }) => !known.has(text.toLowerCase()))
      .slice(0, MORE_QUESTIONS),
  ].slice(0, Math.max(questions.length, MAX_QUESTIONS));
}

export function readQuestionAnswer(params: string) {
  return answers.get(params);
}

/** Keeps the answer to the search with these parameters. */
export function keepQuestionAnswer(params: string, answer: QuestionAnswer) {
  answers.delete(params);
  answers.set(params, answer);
  const oldest = answers.keys().next();
  if (answers.size > MAX_ANSWERS && !oldest.done) answers.delete(oldest.value);
}

/** Looks the answer up. The error is a message for the reader, if any. */
export async function askQuestion(params: string, signal: AbortSignal) {
  const response = await fetch(`/api/question?${params}`, {
    signal,
    cache: "no-store",
  });

  if (response.ok) return (await response.json()) as QuestionAnswer;

  const error = (await response.json().catch(() => undefined)) as
    | { message?: unknown }
    | undefined;
  throw new Error(typeof error?.message === "string" ? error.message : "");
}
