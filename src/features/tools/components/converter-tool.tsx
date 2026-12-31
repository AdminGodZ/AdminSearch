"use client";

import { ArrowLeftRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { CopyButton } from "@/features/search/components/copy-button";
import { ToolStage } from "@/features/tools/components/tool-stage";
import { calculate } from "@/features/tools/lib/calculate";
import type { AskedConversion } from "@/features/tools/lib/find-conversion";
import {
  convert,
  QUANTITIES,
  type Quantity,
  type Unit,
  unitsOf,
} from "@/features/tools/lib/units";

/** What people change into each other most often. */
const COMMON: Partial<Record<Quantity, [from: string, to: string]>> = {
  length: ["cm", "in"],
  mass: ["kg", "lb"],
  volume: ["l", "gal"],
  area: ["m2", "ft2"],
  data: ["gb", "mb"],
  time: ["h", "min"],
  energy: ["kcal", "kj"],
  power: ["kw", "ps"],
  pressure: ["bar", "psi"],
  frequency: ["mhz", "hz"],
  fuel: ["l100", "mpg"],
};
const DIGITS = 10;
/** Enough to get an idea. */
const HINT_DIGITS = 6;

function commonPair(quantity: Quantity) {
  const [from, to] = COMMON[quantity] ?? unitsOf(quantity).map(({ id }) => id);
  return { from, to };
}

/** With as many digits as mean something, and none of the rounding noise. */
function write(value: number, locale: string, digits = DIGITS) {
  if (!Number.isFinite(value)) return "";
  const size = Math.abs(value);
  return new Intl.NumberFormat(locale, {
    maximumSignificantDigits: digits,
    notation: size && (size < 1e-6 || size >= 1e15) ? "scientific" : "standard",
  }).format(value);
}

type State = {
  quantity: Quantity;
  from: string;
  to: string;
  /** What was typed, and on which side. */
  text: string;
  side: "from" | "to";
};

export default function ConverterTool({ start }: { start: AskedConversion }) {
  const t = useTranslations("Tools");
  const locale = useLocale();
  const [state, setState] = useState<State>(() => {
    const quantity = start.quantity ?? "length";
    return {
      quantity,
      ...commonPair(quantity),
      ...(start.from && start.to ? { from: start.from, to: start.to } : {}),
      text: write(start.amount ?? 1, locale),
      side: "from",
    };
  });
  const { from, quantity, side, text, to } = state;
  const units = unitsOf(quantity);

  const typed = calculate(text, { locale });
  const other =
    typed === undefined
      ? ""
      : write(
          side === "from"
            ? convert(typed, { quantity, from, to })
            : convert(typed, { quantity, from: to, to: from }),
          locale,
        );
  const shown = {
    from: side === "from" ? text : other,
    to: side === "to" ? text : other,
  };
  const change = (part: Partial<State>) => setState({ ...state, ...part });
  /** Choosing the same unit on both sides swaps them. */
  const choose = (end: "from" | "to", id: string) => {
    const opposite = end === "from" ? "to" : "from";
    change({
      [end]: id,
      ...(state[opposite] === id ? { [opposite]: state[end] } : {}),
    });
  };

  const symbolOf = (id: string) =>
    units.find((unit) => unit.id === id)?.symbol ?? "";
  const one = write(convert(1, { quantity, from, to }), locale, HINT_DIGITS);
  const back = write(
    convert(1, { quantity, from: to, to: from }),
    locale,
    HINT_DIGITS,
  );
  const height =
    to === "ft" && from !== "in" ? feetAndInches(shown.to, locale) : undefined;

  return (
    <>
      <ToolStage className="flex items-end gap-2 max-sm:flex-col max-sm:items-stretch">
        <Side
          label={t("converterFrom")}
          unit={from}
          units={units}
          value={shown.from}
          onChange={(next) => change({ text: next, side: "from" })}
          onChoose={(id) => choose("from", id)}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("converterSwap")}
          title={t("converterSwap")}
          onClick={() => change({ from: to, to: from, side: "from" })}
          className="max-sm:-my-1 max-sm:self-center"
        >
          <ArrowLeftRight
            className="size-4.5 max-sm:rotate-90"
            strokeWidth={1.75}
          />
        </Button>
        <Side
          label={t("converterTo")}
          unit={to}
          units={units}
          value={shown.to}
          onChange={(next) => change({ text: next, side: "to" })}
          onChoose={(id) => choose("to", id)}
          canCopy
        />
      </ToolStage>
      <div className="-mx-2 mt-2 flex items-center justify-between gap-3">
        <p className="min-w-0 pl-2 text-[13px] leading-5 text-muted-foreground tabular-nums">
          {quantity === "temperature" || quantity === "fuel"
            ? null
            : `1 ${symbolOf(from)} = ${one} ${symbolOf(to)} · 1 ${symbolOf(to)} = ${back} ${symbolOf(from)}`}
          {height ? ` · ${height}` : null}
        </p>
        <Select
          value={quantity}
          onValueChange={(value) =>
            change({
              quantity: value as Quantity,
              ...commonPair(value as Quantity),
              ...(typed === undefined ? { text: "1" } : {}),
            })
          }
        >
          <SelectTrigger
            aria-label={t("converterKind")}
            className="h-9 shrink-0"
          >
            {t(`quantities.${quantity}`)}
          </SelectTrigger>
          <SelectContent align="end">
            {QUANTITIES.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {t(`quantities.${kind}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </>
  );
}

/** "5 ft 10.9 in", as the height of people is written. */
function feetAndInches(text: string, locale: string) {
  const feet = calculate(text, { locale });
  if (feet === undefined || feet < 1 || feet > 100 || Number.isInteger(feet))
    return;
  const tenths = Math.round(feet * 120);
  return `${Math.floor(tenths / 120)} ft ${write((tenths % 120) / 10, locale)} in`;
}

function Side({
  canCopy = false,
  label,
  onChange,
  onChoose,
  unit,
  units,
  value,
}: {
  canCopy?: boolean;
  label: string;
  onChange: (value: string) => void;
  onChoose: (id: string) => void;
  unit: string;
  units: Unit[];
  value: string;
}) {
  const t = useTranslations("Tools");
  const language = useLocale() === "de" ? "de" : "en";
  const name = units.find(({ id }) => id === unit)?.names[language] ?? "";

  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center">
        <input
          aria-label={t("converterAmount", { unit: name })}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          className={`h-14 w-full min-w-0 rounded-xl bg-transparent px-2 tracking-[-0.03em] tabular-nums outline-hidden transition-colors hover:bg-hover focus:bg-focus ${value.length > 12 ? "text-xl" : "text-[32px]"}`}
        />
        {canCopy ? (
          <CopyButton label={t("copyResult")} text={value} className="size-9" />
        ) : null}
      </div>
      <Select value={unit} onValueChange={onChoose}>
        <SelectTrigger
          aria-label={label}
          className="mt-1 w-full bg-muted pr-2.5 pl-2.5"
        >
          <span className="truncate">{name}</span>
        </SelectTrigger>
        <SelectContent>
          {units.map(({ id, names, symbol }) => (
            <SelectItem key={id} value={id}>
              {names[language]}
              <span className="ml-2 text-muted-foreground">{symbol}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
