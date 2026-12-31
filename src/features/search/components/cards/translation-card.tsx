"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

import {
  CardFooter,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import { CopyButton } from "@/features/search/components/copy-button";
import type { Translation, TranslationCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Longer texts are for reading, not for a glance. */
const LARGE_TEXT = 60;

export function TranslationCardPanel({
  card: { from, to, words },
}: {
  card: TranslationCard;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const isLarge = Math.max(from.text.length, to.text.length) <= LARGE_TEXT;

  return (
    <CardShell labelledBy={`${id}-title`}>
      <h2 id={`${id}-title`} className="sr-only">
        {t("translation")}
      </h2>
      <div className="grid gap-2 sm:grid-cols-2">
        <Side translation={from} isLarge={isLarge} className="sm:py-3" />
        <div className="-mx-2 flex items-start justify-between gap-2 rounded-2xl bg-raised py-3 pr-2 pl-4 sm:mx-0">
          <Side translation={to} isLarge={isLarge} />
          <CopyButton
            label={t("copyAnswer")}
            text={to.text}
            className="-mt-1 size-9"
          />
        </div>
      </div>

      {words.length ? (
        <div className="mt-4">
          <h3 className="text-[13px] leading-5 text-muted-foreground">
            {t("translationWords")}
          </h3>
          <dl className="mt-1 space-y-1 text-sm leading-5">
            {words.map(({ entries, type }) => (
              <div
                key={type}
                className="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)] gap-x-4"
              >
                <dt className="text-muted-foreground">{type}</dt>
                <dd>
                  <ul className="space-y-1">
                    {entries.map(({ meanings, text }) => (
                      <li key={text}>
                        <span lang={to.code} className="font-medium">
                          {text}
                        </span>{" "}
                        <span className="text-muted-foreground">
                          {meanings}
                        </span>
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}

function Side({
  className,
  isLarge,
  translation: { code, language, sound, text },
}: {
  className?: string;
  isLarge: boolean;
  translation: Translation;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <h3 className="text-[13px] leading-5 text-muted-foreground">
        {language}
      </h3>
      <p
        lang={code}
        dir="auto"
        className={cn(
          "mt-0.5 wrap-break-word whitespace-pre-line",
          isLarge
            ? "text-2xl leading-8 tracking-[-0.015em]"
            : "text-[15px] leading-6",
        )}
      >
        {text}
      </p>
      {sound ? (
        // The app's own font has no phonetic signs.
        <p className="mt-0.5 font-[system-ui] text-sm leading-5 wrap-break-word text-muted-foreground">
          {sound}
        </p>
      ) : null}
    </div>
  );
}
