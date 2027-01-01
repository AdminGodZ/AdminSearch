"use client";

import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { QueryParamUpdates } from "@/features/search/lib/url-state";
import { cn } from "@/lib/utils";

type FiltersProps = {
  language?: string;
  timeRange?: string;
  safeSearch: 0 | 1 | 2;
  onChange: (updates: QueryParamUpdates) => void;
};

type FilterGroup = {
  key: "language" | "timeRange" | "safeSearch";
  label: string;
  value: string;
  /** Whether it narrows down the results. */
  isActive: boolean;
  options: Array<{ value: string; label: string }>;
};

export function Filters({
  language = "auto",
  timeRange = "any",
  safeSearch,
  onChange,
}: FiltersProps) {
  const common = useTranslations("Common");
  const t = useTranslations("Filters");
  const groups: FilterGroup[] = [
    {
      key: "timeRange",
      label: t("time"),
      value: timeRange,
      isActive: timeRange !== "any",
      options: ["any", "day", "month", "year"].map((value) => ({
        value,
        label: common(`timeRanges.${value}`),
      })),
    },
    {
      key: "language",
      label: t("language"),
      value: language,
      isActive: language !== "auto",
      options: [
        { value: "auto", label: t("anyLanguage") },
        ...["en", "de", "fr", "es", "it", "en-US", "de-CH"].map((value) => ({
          value,
          label: common(`languages.${value.replace("-", "")}`),
        })),
      ],
    },
    {
      key: "safeSearch",
      label: t("safeSearch"),
      value: String(safeSearch),
      isActive: false,
      options: [
        { value: "0", label: common("safeSearch.off") },
        { value: "1", label: common("safeSearch.moderate") },
        { value: "2", label: common("safeSearch.strict") },
      ],
    },
  ];
  const activeLabels = groups
    .filter((group) => group.isActive)
    .map(
      ({ options, value }) =>
        options.find((option) => option.value === value)?.label ?? value,
    );
  const isFiltered = activeLabels.length > 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={
            isFiltered
              ? `${t("label")}: ${activeLabels.join(", ")}`
              : t("label")
          }
          title={t("label")}
          // Below the button that starts a search, on one axis with it.
          className={cn(
            "mr-0.5 md:-mr-3.5 md:size-8",
            isFiltered &&
              "bg-selected text-selected-foreground hover:bg-selected hover:text-selected-foreground",
          )}
        >
          <SlidersHorizontal className="size-4.5" strokeWidth={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60">
        <div className="sm:grid sm:grid-cols-[repeat(3,minmax(152px,auto))] sm:gap-x-1">
          {groups.map((group) => (
            <DropdownMenuRadioGroup
              key={group.key}
              aria-label={group.label}
              value={group.value}
            >
              <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
              {group.options.map((option) => (
                <DropdownMenuRadioItem
                  key={option.value}
                  value={option.value}
                  // "auto" and "any" are written explicitly so they override
                  // saved defaults.
                  onSelect={() => onChange({ [group.key]: option.value })}
                >
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          ))}
        </div>
        {isFiltered ? (
          <DropdownMenuItem
            className="mt-1 justify-center font-medium"
            onSelect={() => onChange({ timeRange: "any", language: "auto" })}
          >
            {t("clear")}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
