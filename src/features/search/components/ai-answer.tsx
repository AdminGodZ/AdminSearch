"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import {
  AnswerNote,
  AnswerText,
  type AnswerTextOptions,
} from "@/features/search/components/ai-answer-text";
import { CopyButton } from "@/features/search/components/copy-button";
import {
  type AiAnswerHandlers,
  useAiAnswer,
} from "@/features/search/components/use-ai-answer";
import { answerToText, isFinalAnswer } from "@/features/search/lib/ai-answer";
import type { AiAnswer } from "@/features/search/types";
import { cn } from "@/lib/utils";

const CLOSE_MS = 200;

type AiAnswerPanelProps = AiAnswerHandlers &
  AnswerTextOptions & {
    answer: AiAnswer;
  };

/** What Google's AI writes about the search, above the results. */
export function AiAnswerPanel({
  answer: initial,
  onEnd,
  onExtras,
  ...options
}: AiAnswerPanelProps) {
  const t = useTranslations("Search");
  const id = useId();
  const answer = useAiAnswer(initial, { onEnd, onExtras });
  const { blocks, state } = answer;
  const isWriting = !isFinalAnswer(answer);
  const [isGone, setIsGone] = useState(state === "none");

  useEffect(() => {
    if (state !== "none") return;
    const timeoutId = window.setTimeout(() => setIsGone(true), CLOSE_MS);
    return () => window.clearTimeout(timeoutId);
  }, [state]);

  if (isGone) return null;

  return (
    <section
      aria-labelledby={`${id}-title`}
      aria-busy={isWriting}
      className={cn(
        "grid transition-[grid-template-rows,margin,opacity] duration-200 ease-out md:-mx-5",
        state === "none"
          ? "mb-0 grid-rows-[0fr] opacity-0"
          : "grid-rows-[1fr] opacity-100",
      )}
    >
      <div className="min-h-0 overflow-hidden rounded-3xl bg-muted">
        <header className="flex h-12 items-center justify-between gap-3 pr-2 pl-5 text-[13px]">
          <h2 id={`${id}-title`} className="min-w-0 truncate">
            <span className="font-medium">{t("aiAnswer")}</span>{" "}
            <span className="text-muted-foreground">{t("aiAnswerBy")}</span>
          </h2>
          {blocks.length && !isWriting ? (
            <CopyButton
              label={t("copyAnswer")}
              text={answerToText(blocks)}
              className="size-9"
            />
          ) : null}
        </header>
        <AnswerText
          {...options}
          answer={answer}
          className="px-5"
          footerClassName="pr-5 pl-2"
          keepsHeight
        >
          <AnswerNote answer={answer} />
        </AnswerText>
      </div>
    </section>
  );
}
