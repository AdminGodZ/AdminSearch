"use client";

import { RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** What a game is set to on the left, how it goes, and a way to start again. */
export function GameBar({
  children,
  onRestart,
}: {
  children: ReactNode;
  onRestart: () => void;
}) {
  const t = useTranslations("Tools");

  return (
    <div className="-mx-2 mt-2 flex items-center gap-1">
      {children}
      <Button
        variant="ghost"
        size="icon"
        aria-label={t("games.restart")}
        title={t("games.restart")}
        onClick={onRestart}
        className="ml-auto size-9"
      >
        <RotateCcw className="size-4.5" strokeWidth={1.75} />
      </Button>
    </div>
  );
}

export const LEVELS = ["easy", "medium", "hard"] as const;
export type Level = (typeof LEVELS)[number];
type AnyLevel = Level | "impossible" | "friend";

export function LevelSelect<Name extends AnyLevel>({
  levels,
  onChange,
  value,
}: {
  levels: readonly Name[];
  onChange: (level: Name) => void;
  value: Name;
}) {
  const t = useTranslations("Tools");
  const nameOf = (level: AnyLevel) => t(`games.${level}`);

  return (
    <Select value={value} onValueChange={(level) => onChange(level as Name)}>
      <SelectTrigger
        aria-label={t("games.level")}
        className="mr-2 h-9 shrink-0"
      >
        {nameOf(value)}
      </SelectTrigger>
      <SelectContent>
        {levels.map((level) => (
          <SelectItem key={level} value={level}>
            {nameOf(level)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A small picture and a number, such as a clock and the time. */
export function GameFact({
  children,
  className,
  icon,
  label,
}: {
  children: ReactNode;
  className?: string;
  icon: ReactNode;
  label: string;
}) {
  return (
    <p
      title={label}
      className={cn(
        "flex items-center gap-1.5 px-1.5 text-sm text-muted-foreground tabular-nums [&_svg]:size-4",
        className,
      )}
    >
      {icon}
      <span className="sr-only">{label}:</span>
      {children}
    </p>
  );
}

/** What is said on top of the field before and after a game. */
export function GameNote({
  action,
  children,
  className,
  onAction,
  takesFocus = false,
  title,
}: {
  action: string;
  children?: ReactNode;
  className?: string;
  onAction: () => void;
  /** For what comes up while somebody plays, so that Enter goes on. */
  takesFocus?: boolean;
  title?: string;
}) {
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (takesFocus) button.current?.focus({ preventScroll: true });
  }, [takesFocus]);

  return (
    <div
      className={cn(
        "appear absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 rounded-xl bg-raised/90 p-4 text-center",
        className,
      )}
    >
      {title || children ? (
        <div role="status">
          {title ? (
            <p className="text-[26px] leading-8 tracking-[-0.03em]">{title}</p>
          ) : null}
          {children ? (
            <p className="mt-1 text-sm leading-5 text-balance text-muted-foreground tabular-nums">
              {children}
            </p>
          ) : null}
        </div>
      ) : null}
      <Button ref={button} variant="solid" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}
