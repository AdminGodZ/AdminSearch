"use client";

import { useEffect, useEffectEvent, useState } from "react";

import {
  endAiAnswer,
  followAiAnswer,
  isFinalAnswer,
} from "@/features/search/lib/ai-answer";
import type { AiAnswer } from "@/features/search/types";

/**
 * Follows an answer that was still being written when the search responded.
 * `onEnd` gets the last state, to be kept with the results.
 */
export function useAiAnswer(
  initial: AiAnswer,
  onEnd: (answer: AiAnswer) => void,
) {
  const [latest, setLatest] = useState(initial);
  const { id } = initial;
  const isFinal = isFinalAnswer(initial);
  const getInitial = useEffectEvent(() => initial);
  const end = useEffectEvent((answer: AiAnswer) => {
    setLatest(answer);
    onEnd(answer);
  });

  // The stream ends with the answer or when the page is left.
  // react-doctor-disable-next-line no-fetch-in-effect, react-doctor/no-set-state-after-await-in-effect
  useEffect(() => {
    if (isFinal) return;

    const controller = new AbortController();
    let last = getInitial();
    const finish = () => {
      if (!controller.signal.aborted) end(endAiAnswer(last));
    };

    followAiAnswer(
      id,
      (answer) => {
        last = answer;
        if (!controller.signal.aborted && !isFinalAnswer(answer)) {
          setLatest(answer);
        }
      },
      controller.signal,
    ).then(finish, finish);

    return () => controller.abort();
  }, [id, isFinal]);

  return isFinal ? initial : latest;
}
