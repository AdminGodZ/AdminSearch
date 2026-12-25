"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useState } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { searchTabTriggerClassName } from "@/features/search/components/search-tabs";
import { cn } from "@/lib/utils";

type FiltersProps = {
  language?: string;
  timeRange?: string;
  safeSearch: 0 | 1 | 2;
  onFilterChange: (group: FilterGroupKey, value: string) => void;
};

type FilterGroupKey = "language" | "timeRange" | "safeSearch";

type FilterOption = {
  value: string;
  label: string;
};

function getOptionLabel(options: FilterOption[], value: string) {
  return options.find((option) => option.value === value)?.label ?? value;
}

export function Filters({
  language,
  timeRange,
  safeSearch,
  onFilterChange,
}: FiltersProps) {
  const common = useTranslations("Common");
  const t = useTranslations("Filters");
  const [isNarrow, setIsNarrow] = useState(false);

  const languages: FilterOption[] = [
    { value: "auto", label: common("languages.auto") },
    { value: "en", label: common("languages.en") },
    { value: "de", label: common("languages.de") },
    { value: "fr", label: common("languages.fr") },
    { value: "es", label: common("languages.es") },
    { value: "it", label: common("languages.it") },
    { value: "en-US", label: common("languages.enUS") },
    { value: "de-CH", label: common("languages.deCH") },
  ];
  const timeRanges: FilterOption[] = [
    { value: "any", label: common("timeRanges.any") },
    { value: "day", label: common("timeRanges.day") },
    { value: "month", label: common("timeRanges.month") },
    { value: "year", label: common("timeRanges.year") },
  ];
  const safeSearchOptions: FilterOption[] = [
    { value: "0", label: common("safeSearch.off") },
    { value: "1", label: common("safeSearch.moderate") },
    { value: "2", label: common("safeSearch.strict") },
  ];
  const groups = [
    {
      key: "language" as const,
      label: t("language"),
      value: language ?? "auto",
      options: languages,
    },
    {
      key: "timeRange" as const,
      label: t("time"),
      value: timeRange ?? "any",
      options: timeRanges,
    },
    {
      key: "safeSearch" as const,
      label: t("safeSearch"),
      value: String(safeSearch),
      options: safeSearchOptions,
    },
  ] satisfies Array<{
    key: FilterGroupKey;
    label: string;
    value: string;
    options: FilterOption[];
  }>;

  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (open) setIsNarrow(window.matchMedia("(width < 40rem)").matches);
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            searchTabTriggerClassName,
            "inline-flex items-center justify-center gap-1.5 leading-none data-[state=open]:border-b-transparent data-[state=open]:text-foreground dark:data-[state=open]:text-white",
          )}
          aria-label={t("moreAria")}
        >
          <span>{t("more")}</span>
          <ChevronDown className="pointer-events-none size-4" />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        sideOffset={8}
        className="min-w-[220px] rounded-2xl p-1"
      >
        {groups.map((group) => {
          const options = (
            <DropdownMenuRadioGroup
              aria-label={group.label}
              value={group.value}
            >
              {group.options.map((option) => (
                <DropdownMenuRadioItem
                  key={option.value}
                  value={option.value}
                  className={cn(
                    "rounded-xl py-2.5 pr-8 pl-3",
                    option.value === group.value
                      ? "text-foreground"
                      : "text-[var(--text-body)]",
                  )}
                  // "auto" and "any" are written explicitly so they override
                  // saved defaults.
                  onSelect={() => onFilterChange(group.key, option.value)}
                >
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          );

          // Phones have no room beside the menu: a submenu would open with
          // its labels off screen.
          if (isNarrow) {
            return (
              <Fragment key={group.key}>
                <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                {options}
              </Fragment>
            );
          }

          return (
            <DropdownMenuSub key={group.key}>
              <DropdownMenuSubTrigger className="rounded-xl py-2.5 pr-3 pl-3">
                <div className="min-w-0">
                  <p className="text-sm leading-5">{group.label}</p>
                  <p className="truncate text-sm text-[var(--text-soft-alt)]">
                    {getOptionLabel(group.options, group.value)}
                  </p>
                </div>
              </DropdownMenuSubTrigger>

              <DropdownMenuSubContent
                sideOffset={12}
                className="min-w-[220px] rounded-2xl p-1"
              >
                {options}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
