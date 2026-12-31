"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useIsBrowser } from "@/features/search/lib/match-time";
import { cn } from "@/lib/utils";

/** The surface of everything that answers a search above its results. */
export function CardShell({
  children,
  className,
  labelledBy,
}: {
  children: ReactNode;
  className?: string;
  labelledBy: string;
}) {
  return (
    <section
      aria-labelledby={labelledBy}
      className={cn("rounded-3xl bg-muted px-5 pt-4 pb-4 md:-mx-5", className)}
    >
      {children}
    </section>
  );
}

/** What a card is about, with something next to it if that has children. */
export function CardHeader({
  children,
  id,
  notes = [],
  title,
}: {
  children?: ReactNode;
  id: string;
  notes?: (string | undefined)[];
  title: string;
}) {
  const note = notes.filter(Boolean).join(" · ");

  return (
    <header className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h2
          id={id}
          className="text-[17px] leading-6 font-medium tracking-[-0.006em] text-balance wrap-break-word"
        >
          {title}
        </h2>
        {note ? (
          <p className="text-[13px] leading-5 text-pretty text-muted-foreground">
            {note}
          </p>
        ) : null}
      </div>
      {children}
    </header>
  );
}

/** Opens the rest of a list, or closes it again. */
export function ShowAllButton({
  className,
  count,
  isOpen,
  onToggle,
}: {
  className?: string;
  count: number;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("Search");

  return (
    <Button
      variant="ghost"
      aria-expanded={isOpen}
      onClick={onToggle}
      className={cn("mt-1 ml-1.5 h-8 px-2.5 text-[13px]", className)}
    >
      {isOpen ? t("showLess") : t("cardsShowAll", { count })}
    </Button>
  );
}

/** "As of 14:05", once it is known where the reader is. */
export function useAsOf(time: string | undefined) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const isBrowser = useIsBrowser();

  return time && isBrowser
    ? t("cardsAsOf", {
        time: new Intl.DateTimeFormat(locale, {
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date(time)),
      })
    : undefined;
}

/** Small print at the end: when that was true, and who says so. */
export function CardFooter({
  className,
  notes,
}: {
  className?: string;
  notes: (string | undefined)[];
}) {
  return (
    <p
      className={cn(
        "mt-3 text-xs leading-4 text-pretty text-muted-foreground",
        className,
      )}
    >
      {notes.filter(Boolean).join(" · ")}
    </p>
  );
}
