"use client";

import { useTranslations } from "next-intl";

import { CopyButton } from "@/features/search/components/copy-button";
import { splitAnswer } from "@/features/search/lib/answer-parts";
import { cn } from "@/lib/utils";

export function SearchAnswers({ answers }: { answers: string[] }) {
  const t = useTranslations("Search");

  return answers.map((answer) => {
    const { question, result } = splitAnswer(answer);

    return (
      <div
        key={answer}
        className="flex items-end justify-between gap-4 rounded-3xl bg-selected py-5 pr-4 pl-5 text-selected-foreground md:-mx-5"
      >
        <div className="min-w-0">
          {question ? (
            <p className="text-sm leading-5 wrap-anywhere opacity-75">
              {question} {answer.includes(" = ") ? "=" : null}
            </p>
          ) : null}
          <p
            className={cn(
              "wrap-anywhere",
              result.length <= 28
                ? "text-[32px] leading-10 tracking-[-0.03em]"
                : "text-base leading-6",
            )}
          >
            {result}
          </p>
        </div>
        <CopyButton label={t("copyAnswer")} text={result} />
      </div>
    );
  });
}
