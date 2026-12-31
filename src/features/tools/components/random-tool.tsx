"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { useShuffle } from "@/features/tools/components/use-shuffle";
import { randomInteger } from "@/features/tools/lib/random";
import { cn } from "@/lib/utils";

/** What the search can ask for as well. */
const MAX = 999_999_999;

function clean(text: string) {
  const sign = text.trim().startsWith("-") ? "-" : "";
  return sign + text.replace(/\D/gu, "").slice(0, String(MAX).length);
}

function LimitField({
  label,
  onChange,
  onEnter,
  value,
}: {
  label: string;
  onChange: (value: string) => void;
  onEnter: () => void;
  value: string;
}) {
  return (
    <label className="flex h-10 min-w-0 items-center gap-2 rounded-full bg-muted pr-1 pl-3.5 text-sm max-sm:flex-1 transition-colors focus-within:bg-focus hover:bg-accent focus-within:hover:bg-focus">
      <span className="text-muted-foreground">{label}</span>
      <input
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(clean(event.target.value))}
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => {
          if (event.key === "Enter") onEnter();
        }}
        size={Math.max(value.length, 3) + 2}
        className="h-10 min-w-0 bg-transparent max-sm:w-full font-medium tabular-nums outline-hidden"
      />
    </label>
  );
}

export default function RandomTool({
  from = 1,
  to = 100,
}: {
  from?: number;
  to?: number;
}) {
  const t = useTranslations("Tools");
  const format = useFormatter();
  const [low, setLow] = useState(String(from));
  const [high, setHigh] = useState(String(to));

  // An empty field counts as nothing. The order does not matter.
  const limits = [Number(low) || 0, Number(high) || 0];
  const { isShuffling, shuffle, value } = useShuffle(() =>
    randomInteger(Math.min(...limits), Math.max(...limits)),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: The search asked for one number.
  useEffect(shuffle, []);

  const text = value === undefined ? "–" : format.number(value);

  return (
    <ToolStage className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
      <p
        role="status"
        aria-busy={isShuffling}
        className={cn(
          "min-w-0 px-2 tracking-[-0.03em] tabular-nums transition-colors",
          text.length > 9
            ? "text-[40px] leading-[64px]"
            : "text-[56px] leading-[64px]",
          isShuffling && "text-muted-foreground",
        )}
      >
        {text}
      </p>
      <div className="flex items-center gap-2 max-sm:w-full sm:pr-1">
        <LimitField
          label={t("randomFrom")}
          value={low}
          onChange={setLow}
          onEnter={shuffle}
        />
        <LimitField
          label={t("randomTo")}
          value={high}
          onChange={setHigh}
          onEnter={shuffle}
        />
        <Button variant="solid" onClick={shuffle}>
          {t("randomDraw")}
        </Button>
      </div>
    </ToolStage>
  );
}
