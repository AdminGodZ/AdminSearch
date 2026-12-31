"use client";

import { useEffect, useEffectEvent, useState } from "react";

import {
  endAiAnswer,
  followAiAnswer,
  isFinalAnswer,
} from "@/features/search/lib/ai-answer";
import type { AiAnswer, InfoBox } from "@/features/search/types";

export type AiAnswerHandlers = {
  /** Gets the last state, to be kept with the results. */
  onEnd: (answer: AiAnswer, infoBox?: InfoBox) => void;
  /** Gets the info box if the search responded before it was there. */
  onInfoBox?: (infoBox: InfoBox) => void;
};

/** Follows an answer that was still being written when the search responded. */
export function useAiAnswer(
  initial: AiAnswer,
  { onEnd, onInfoBox }: AiAnswerHandlers,
) {
  const [latest, setLatest] = useState(initial);
  const { id } = initial;
  const isFinal = isFinalAnswer(initial);
  const getInitial = useEffectEvent(() => initial);
  const wantsInfoBox = useEffectEvent(() => Boolean(onInfoBox));
  const showInfoBox = useEffectEvent((infoBox: InfoBox) =>
    onInfoBox?.(infoBox),
  );
  const end = useEffectEvent((answer: AiAnswer, infoBox?: InfoBox) => {
    setLatest(answer);
    onEnd(answer, infoBox);
  });

  // The stream ends with the answer or when the page is left.
  // react-doctor-disable-next-line no-fetch-in-effect, react-doctor/no-set-state-after-await-in-effect
  useEffect(() => {
    if (isFinal) return;

    const controller = new AbortController();
    const { signal } = controller;
    let last = getInitial();
    let infoBox: InfoBox | undefined;
    const finish = () => {
      if (!signal.aborted) end(endAiAnswer(last), infoBox);
    };

    followAiAnswer(id, {
      signal,
      onChange(answer) {
        last = answer;
        if (!signal.aborted && !isFinalAnswer(answer)) setLatest(answer);
      },
      ...(wantsInfoBox()
        ? {
            onInfoBox(box) {
              infoBox = box;
              if (!signal.aborted) showInfoBox(box);
            },
          }
        : {}),
    }).then(finish, finish);

    return () => controller.abort();
  }, [id, isFinal]);

  return isFinal ? initial : latest;
}
