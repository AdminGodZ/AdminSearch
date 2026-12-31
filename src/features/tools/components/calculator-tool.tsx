"use client";

import { Delete } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, type ReactNode, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { CopyButton } from "@/features/search/components/copy-button";
import { formatCalculatedNumber } from "@/features/search/lib/calculator-query";
import { ToolStage } from "@/features/tools/components/tool-stage";
import {
  type AngleUnit,
  calculate,
  closeBrackets,
  describe,
  dropLast,
} from "@/features/tools/lib/calculate";
import { cn } from "@/lib/utils";

type Result = {
  /** What was calculated. */
  text: string;
  value: number;
};

type Key = {
  label: ReactNode;
  /** What it writes. */
  text: string;
  /** What it writes after "Inv". */
  inverse?: { label: ReactNode; text: string };
  /** For screen readers, if the label says too little. */
  name?: string;
};

function Power({ base, power }: { base: string; power: string }) {
  return (
    <span>
      {base}
      <sup className="text-[0.7em]">{power}</sup>
    </span>
  );
}

const FACTORIAL: Key = { label: "x!", text: "!", name: "!" };
const ROWS: Key[][] = [
  [
    {
      label: "sin",
      text: "sin(",
      inverse: { label: <Power base="sin" power="−1" />, text: "asin(" },
    },
    {
      label: "ln",
      text: "ln(",
      inverse: { label: <Power base="e" power="x" />, text: "e^" },
    },
    ...["7", "8", "9"].map((digit) => ({ label: digit, text: digit })),
    { label: "÷", text: "÷" },
  ],
  [
    { label: "π", text: "π" },
    {
      label: "cos",
      text: "cos(",
      inverse: { label: <Power base="cos" power="−1" />, text: "acos(" },
    },
    {
      label: "log",
      text: "log(",
      inverse: { label: <Power base="10" power="x" />, text: "10^" },
    },
    ...["4", "5", "6"].map((digit) => ({ label: digit, text: digit })),
    { label: "×", text: "×" },
  ],
  [
    { label: "e", text: "e" },
    {
      label: "tan",
      text: "tan(",
      inverse: { label: <Power base="tan" power="−1" />, text: "atan(" },
    },
    {
      label: "√",
      text: "√(",
      inverse: { label: <Power base="x" power="2" />, text: "^2" },
    },
    ...["1", "2", "3"].map((digit) => ({ label: digit, text: digit })),
    { label: "−", text: "−" },
  ],
  [
    { label: "Ans", text: "Ans" },
    { label: "EXP", text: "e+" },
    {
      label: <Power base="x" power="y" />,
      text: "^",
      name: "^",
      inverse: { label: <Power base="x" power="1/y" />, text: "^(1÷" },
    },
    { label: "0", text: "0" },
  ],
];

/** These go on with the last result. Everything else starts over. */
const GOES_ON = /^[-+*/^%!×÷−]/u;

export default function CalculatorTool({
  calculation,
}: {
  calculation?: string;
}) {
  const t = useTranslations("Tools");
  const locale = useLocale();
  const decimal = locale === "de" ? "," : ".";
  const inputRef = useRef<HTMLInputElement>(null);

  /** The number as this calculator writes and reads it. */
  const write = (value: number) =>
    (formatCalculatedNumber(value) ?? "")
      .replace(".", decimal)
      .replace("-", "−");
  const run = (text: string, options = {}): Result | undefined => {
    const value = calculate(closeBrackets(text), { locale, ...options });
    // Too large to be written down.
    return value === undefined || !write(value) ? undefined : { text, value };
  };

  const [result, setResult] = useState(() =>
    calculation ? run(calculation) : undefined,
  );
  const [text, setText] = useState(() => (result ? write(result.value) : ""));
  const [angles, setAngles] = useState<AngleUnit>("radians");
  const [isInverse, setIsInverse] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  /** Nothing was changed since "=". */
  const isResult = result !== undefined && text === write(result.value);
  const preview =
    isResult || /^[−\d.,]*$/u.test(text)
      ? undefined
      : run(text, { angles, answer: result?.value });

  const change = (next: string) => {
    setText(next);
    setHasFailed(false);
  };
  const press = (sign: string) => {
    if (isResult) {
      change(GOES_ON.test(sign) ? text + sign : sign);
      return;
    }
    const input = inputRef.current;
    const isTyping = input && document.activeElement === input;
    const start = isTyping
      ? (input.selectionStart ?? text.length)
      : text.length;
    const end = isTyping ? (input.selectionEnd ?? start) : start;
    // "2e+3" would be 2000.
    const isProduct = sign === "e" && /\d$/u.test(text.slice(0, start));
    const added = isProduct ? "×e" : sign;
    change(text.slice(0, start) + added + text.slice(end));
    if (isTyping)
      requestAnimationFrame(() =>
        input.setSelectionRange(start + added.length, start + added.length),
      );
  };
  const finish = () => {
    if (!text || isResult) return;
    const next = run(text, { angles, answer: result?.value });
    setHasFailed(!next);
    if (!next) return;
    setResult(next);
    setText(write(next.value));
  };
  const clear = () => {
    change("");
    // "Ans" still knows it.
    setIsInverse(false);
  };

  const note = hasFailed
    ? t("calculatorError")
    : isResult
      ? `${describe(closeBrackets(result.text), locale)} =`
      : preview && `= ${write(preview.value)}`;

  const key = (
    { inverse, label, name, text: added }: Key,
    className?: string,
  ) => {
    const shown = isInverse && inverse ? inverse : { label, text: added };
    return (
      <Button
        key={added}
        aria-label={
          name ?? (typeof shown.label === "string" ? undefined : shown.text)
        }
        // The caret stays where it is.
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          press(shown.text);
          setIsInverse(false);
        }}
        className={cn("h-11 min-w-0 px-0 sm:h-10", className)}
      >
        {shown.label}
      </Button>
    );
  };
  const quiet = "bg-transparent text-muted-foreground hover:bg-hover";

  return (
    <ToolStage>
      <div className="flex items-end gap-2 pb-3 pl-1">
        <div className="min-w-0 flex-1 text-right">
          <p
            role="status"
            className={cn(
              "h-5 truncate px-2 text-sm leading-5 tabular-nums",
              hasFailed ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {note}
          </p>
          <input
            ref={inputRef}
            aria-label={t("calculation")}
            // The keys below are enough on a phone.
            inputMode="none"
            autoComplete="off"
            spellCheck={false}
            placeholder="0"
            value={text}
            onChange={(event) => {
              const next = event.target.value;
              const added = next.slice(text.length);
              // A digit after a result starts a new calculation.
              change(
                isResult &&
                  added.length === 1 &&
                  next.startsWith(text) &&
                  !GOES_ON.test(added)
                  ? added
                  : next,
              );
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "=") {
                event.preventDefault();
                finish();
              }
              if (event.key === "Escape") clear();
            }}
            className={cn(
              "block h-12 w-full rounded-xl bg-transparent px-2 text-right tracking-[-0.03em] tabular-nums outline-hidden transition-colors placeholder:text-foreground hover:bg-hover focus:bg-focus",
              text.length > 16 ? "text-xl" : "text-[40px]",
            )}
          />
        </div>
        <CopyButton
          label={t("copyResult")}
          text={
            isResult || !preview
              ? text.replace("−", "-")
              : write(preview.value).replace("−", "-")
          }
          className="mb-1"
        />
      </div>

      <fieldset
        aria-label={t("calculatorKeys")}
        className="grid grid-cols-7 gap-1 sm:gap-1.5"
      >
        <Button
          aria-label={t(
            angles === "radians" ? "calculatorRadians" : "calculatorDegrees",
          )}
          title={t(
            angles === "radians" ? "calculatorRadians" : "calculatorDegrees",
          )}
          onClick={() =>
            setAngles(angles === "radians" ? "degrees" : "radians")
          }
          className={cn("h-11 min-w-0 px-0 sm:h-10", quiet)}
        >
          {angles === "radians" ? "Rad" : "Deg"}
        </Button>
        {key(FACTORIAL, quiet)}
        {key({ label: "(", text: "(" }, quiet)}
        {key({ label: ")", text: ")" }, quiet)}
        {key({ label: "%", text: "%" }, quiet)}
        <Button
          aria-label={t("calculatorBack")}
          title={t("calculatorBack")}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => change(isResult ? "" : dropLast(text))}
          className={cn("h-11 min-w-0 px-0 sm:h-10", quiet)}
        >
          <Delete className="size-4.5" strokeWidth={1.75} />
        </Button>
        <Button
          aria-label={t("calculatorClear")}
          title={t("calculatorClear")}
          onPointerDown={(event) => event.preventDefault()}
          onClick={clear}
          className={cn("h-11 min-w-0 px-0 sm:h-10", quiet)}
        >
          AC
        </Button>

        {ROWS.map((row, index) => (
          <Fragment key={row[0].text}>
            {index === 0 ? (
              <Button
                aria-pressed={isInverse}
                aria-label={t("calculatorInverse")}
                title={t("calculatorInverse")}
                onClick={() => setIsInverse(!isInverse)}
                className={cn(
                  "h-11 min-w-0 px-0 sm:h-10",
                  quiet,
                  isInverse && "bg-selected text-selected-foreground",
                )}
              >
                Inv
              </Button>
            ) : null}
            {row.map((item) =>
              key(
                item,
                /^\d$/u.test(item.text)
                  ? "text-lg"
                  : /^[÷×−]$/u.test(item.text)
                    ? "bg-selected text-xl text-selected-foreground"
                    : quiet,
              ),
            )}
          </Fragment>
        ))}
        {key({ label: decimal, text: decimal }, "text-lg")}
        <Button
          variant="solid"
          onPointerDown={(event) => event.preventDefault()}
          onClick={finish}
          aria-label="="
          className="h-11 min-w-0 px-0 text-lg sm:h-10"
        >
          =
        </Button>
        {key(
          { label: "+", text: "+" },
          "bg-selected text-xl text-selected-foreground",
        )}
      </fieldset>
    </ToolStage>
  );
}
