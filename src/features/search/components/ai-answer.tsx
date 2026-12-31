"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import geminiLogo from "@/features/search/assets/gemini.svg";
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
        <header className="flex h-15 items-center justify-between gap-3 pr-2.5 pl-5">
          <h2 id={`${id}-title`}>
            <span className="sr-only">{t("aiAnswer")}</span>
            <span
              aria-hidden="true"
              className="flex items-center gap-2 text-[17px] leading-none font-medium tracking-[-0.015em]"
            >
              <Image src={geminiLogo} alt="" unoptimized className="size-6" />
              Gemini
            </span>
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
