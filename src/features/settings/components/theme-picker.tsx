"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { RadioGroup } from "radix-ui";

import {
  type AppearanceMode,
  appearanceModes,
} from "@/features/settings/lib/themes";
import { cn } from "@/lib/utils";

/** The results page, very small. It looks the same in light and dark mode. */
function MiniPage({
  className,
  isDark = false,
}: {
  className?: string;
  isDark?: boolean;
}) {
  const text = cn("h-1 rounded-full", isDark ? "bg-[#4a4a4a]" : "bg-[#cfcfcf]");

  return (
    <span
      className={cn(
        "absolute inset-x-3 top-3 bottom-0 flex flex-col gap-1.5 rounded-t-lg p-2.5 sm:inset-x-5 sm:top-5 sm:p-3.5",
        isDark ? "bg-black" : "bg-white",
        className,
      )}
    >
      <span
        className={cn(
          "mb-1 h-3 shrink-0 rounded-full sm:h-4",
          isDark ? "bg-[#2a2a2a]" : "bg-[#ebebeb]",
        )}
      />
      {["first", "second"].map((result) => (
        <span key={result} className="flex shrink-0 flex-col gap-1.5 pb-1.5">
          <span
            className={cn(
              "h-1.5 w-1/2 rounded-full",
              isDark ? "bg-[#f4f4f4]" : "bg-[#111111]",
            )}
          />
          <span className={text} />
          <span className={cn(text, "w-4/5")} />
        </span>
      ))}
    </span>
  );
}

export function ThemePicker({
  onChange,
  value,
}: {
  onChange: (value: AppearanceMode) => void;
  value: AppearanceMode;
}) {
  const t = useTranslations("Settings");
  const common = useTranslations("Common");

  return (
    <RadioGroup.Root
      aria-label={t("appearance.themeLabel")}
      orientation="horizontal"
      value={value}
      onValueChange={(next) => onChange(next as AppearanceMode)}
      className="grid grid-cols-3 gap-2.5 sm:gap-4"
    >
      {appearanceModes.map((mode) => (
        <RadioGroup.Item
          key={mode}
          value={mode}
          className="group cursor-pointer rounded-2xl text-sm font-medium text-muted-foreground transition-colors [--focus-fill:transparent] hover:text-foreground data-[state=checked]:text-foreground"
        >
          <span
            aria-hidden="true"
            className="relative block aspect-[16/11] overflow-hidden rounded-2xl bg-field transition-colors group-hover:bg-field-hover group-data-[state=checked]:bg-selected group-key-focus:bg-focus"
          >
            {mode === "dark" ? null : <MiniPage />}
            {mode === "light" ? null : (
              <MiniPage
                isDark
                className={
                  mode === "system" ? "[clip-path:inset(0_0_0_50%)]" : undefined
                }
              />
            )}
          </span>
          <span className="flex h-10 items-center justify-center gap-2">
            <span className="flex size-4.5 items-center justify-center rounded-full bg-foreground/20 text-primary-foreground transition-colors group-data-[state=checked]:bg-primary">
              <Check
                aria-hidden="true"
                className="size-3 scale-50 opacity-0 transition duration-150 ease-out group-data-[state=checked]:scale-100 group-data-[state=checked]:opacity-100"
                strokeWidth={3.5}
              />
            </span>
            {common(`themes.${mode}`)}
          </span>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
