"use client";

import { useEffect, useEffectEvent, useState } from "react";

import {
  endAiAnswer,
  followAiAnswer,
  isFinalAnswer,
} from "@/features/search/lib/ai-answer";
import type { AiAnswer, SearchExtras } from "@/features/search/types";

export type AiAnswerHandlers = {
  /** Gets the last state, to be kept with the results. */
  onEnd: (answer: AiAnswer, extras?: SearchExtras) => void;
  /** Gets cards and info box if the search responded before they were there. */
  onExtras?: (extras: SearchExtras) => void;
};

/** Follows an answer that was still being written when the search responded. */
export function useAiAnswer(
  initial: AiAnswer,
  { onEnd, onExtras }: AiAnswerHandlers,
) {
  const [latest, setLatest] = useState(initial);
  const { id } = initial;
  const isFinal = isFinalAnswer(initial);
  const getInitial = useEffectEvent(() => initial);
  const wantsExtras = useEffectEvent(() => Boolean(onExtras));
  const showExtras = useEffectEvent((extras: SearchExtras) =>
    onExtras?.(extras),
  );
  const end = useEffectEvent((answer: AiAnswer, extras?: SearchExtras) => {
    setLatest(answer);
    onEnd(answer, extras);
  });

  // The stream ends with the answer or when the page is left.
  // react-doctor-disable-next-line no-fetch-in-effect, react-doctor/no-set-state-after-await-in-effect
  useEffect(() => {
    if (isFinal) return;

    const controller = new AbortController();
    const { signal } = controller;
    let last = getInitial();
    let extras: SearchExtras | undefined;
    const finish = () => {
      if (!signal.aborted) end(endAiAnswer(last), extras);
    };

    followAiAnswer(id, {
      signal,
      onChange(answer) {
        last = answer;
        if (!signal.aborted && !isFinalAnswer(answer)) setLatest(answer);
      },
      ...(wantsExtras()
        ? {
            onExtras(late) {
              extras = late;
              if (!signal.aborted) showExtras(late);
            },
          }
        : {}),
    }).then(finish, finish);

    return () => controller.abort();
  }, [id, isFinal]);

  return isFinal ? initial : latest;
}
