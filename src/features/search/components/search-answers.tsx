"use client";

import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { splitAnswer } from "@/features/search/lib/answer-parts";
import { cn } from "@/lib/utils";

const COPIED_MS = 1600;

function CopyButton({ text }: { text: string }) {
  const t = useTranslations("Search");
  const [copied, setCopied] = useState(false);
  const [canCopy, setCanCopy] = useState(false);

  useEffect(() => {
    // Browsers only offer the clipboard over HTTPS and on this computer.
    setCanCopy(Boolean(navigator.clipboard));
  }, []);

  useEffect(() => {
    if (!copied) return;
    const timeoutId = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timeoutId);
  }, [copied]);

  if (!canCopy) {
    return null;
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => undefined,
        );
      }}
      aria-label={t(copied ? "copied" : "copyAnswer")}
    >
      {copied ? (
        <Check className="size-4.5 animate-in zoom-in-50 text-foreground duration-200" />
      ) : (
        <Copy className="size-4.5" strokeWidth={1.75} />
      )}
    </Button>
  );
}

export function SearchAnswers({ answers }: { answers: string[] }) {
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
        <CopyButton text={result} />
      </div>
    );
  });
}
