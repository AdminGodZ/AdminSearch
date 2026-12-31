// What the browser gets to see of an answer that an engine's AI writes. The
// search responds with what is there; the browser follows the rest by the
// answer's id at /api/answer.

import { setTimeout as delay } from "node:timers/promises";
import { LRUCache } from "lru-cache";

import type { LiveAnswer } from "../../../server/engines/live-answer.ts";
import type { AiAnswer, AiAnswerUpdate, AnswerSource } from "../types.ts";
import { shareExtras } from "./extras.ts";
import { createLink } from "./open-link.ts";

/** Pieces arrive every few milliseconds; nobody can read that fast. */
const UPDATE_MS = 200;

// The page and the API route can load separate copies of this module.
const storeKey = Symbol.for("adminsearch.ai-answers");
const processWide = globalThis as typeof globalThis & {
  [storeKey]?: LRUCache<string, LiveAnswer>;
};
processWide[storeKey] ??= new LRUCache({ max: 200, ttl: 30 * 60_000 });
const answers = processWide[storeKey];

/** The answer as it is now; undefined when there is none. */
export function shareAiAnswer(
  answer: LiveAnswer | undefined,
  cleanTracking: boolean,
): AiAnswer | undefined {
  if (!answer || answer.state === "none") return undefined;

  if (!answer.isFinal) answers.set(answer.id, answer);

  return describeAnswer(answer, cleanTracking);
}

export function findAiAnswer(id: string | null) {
  return id ? answers.get(id) : undefined;
}

function describeAnswer(answer: LiveAnswer, cleanTracking: boolean): AiAnswer {
  const { blocks, sources } = answer.read();
  return {
    id: answer.id,
    state: answer.state,
    blocks,
    sources: sources.map(
      (source): AnswerSource => ({
        title: source.title,
        ...createLink(source, cleanTracking),
        ...(source.source ? { site: source.source } : {}),
      }),
    ),
  };
}

type StreamOptions = {
  cleanTracking: boolean;
  /** Whether cards and info box are wanted, as the search was without. */
  withExtras?: boolean;
};

async function* describeProgress(
  answer: LiveAnswer,
  { cleanTracking, withExtras }: StreamOptions,
) {
  let needsExtras = withExtras;

  for (;;) {
    const changed = answer.changed();
    const { isFinal } = answer;
    const extras = needsExtras ? answer.readExtras() : undefined;
    const update: AiAnswerUpdate = {
      ...describeAnswer(answer, cleanTracking),
      // Once is enough: the picture is larger than most answers.
      ...(extras ? shareExtras(extras, cleanTracking) : {}),
    };
    needsExtras &&= !extras;

    yield `${JSON.stringify(update)}\n`;

    if (isFinal) return;

    await changed;
    if (!answer.isFinal) await delay(UPDATE_MS);
  }
}

/** The answer as it grows, one line of JSON for each state of it. */
export function streamAiAnswer(answer: LiveAnswer, options: StreamOptions) {
  const states = describeProgress(answer, options);
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await states.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      },
      cancel() {
        void states.return();
      },
    },
    // Nothing is prepared ahead: it would be outdated when it is sent.
    { highWaterMark: 0 },
  );
}
