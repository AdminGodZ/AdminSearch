"use client";

import { useTranslations } from "next-intl";

import { CopyButton } from "@/features/search/components/copy-button";
import { splitAnswer } from "@/features/search/lib/answer-parts";
import type { FactCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Answers of this server, which are only text. */
export function SearchAnswers({ answers }: { answers: string[] }) {
  return answers.map((answer) => {
    const { question, result } = splitAnswer(answer);

    return (
      <ShortAnswer
        key={answer}
        title={
          question && (answer.includes(" = ") ? `${question} =` : question)
        }
        value={result}
      />
    );
  });
}

/** An answer that is large enough to be read at a glance. */
export function ShortAnswer({
  notes = [],
  title,
  value,
}: Partial<FactCard> & { value: string }) {
  const t = useTranslations("Search");

  return (
    <div className="flex items-end justify-between gap-4 rounded-3xl bg-selected py-5 pr-4 pl-5 text-selected-foreground md:-mx-5">
      <div className="min-w-0">
        {title ? (
          <p className="text-sm leading-5 wrap-anywhere opacity-75">{title}</p>
        ) : null}
        <p
          className={cn(
            "wrap-anywhere",
            value.length <= 28
              ? "text-[32px] leading-10 tracking-[-0.03em]"
              : "text-base leading-6",
          )}
        >
          {value}
        </p>
        {notes.map((note) => (
          <p key={note} className="mt-0.5 text-sm leading-5 opacity-75">
            {note}
          </p>
        ))}
      </div>
      <CopyButton label={t("copyAnswer")} text={value} />
    </div>
  );
}
