"use client";

import { ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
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
  const isFiltered = groups.some((group) => group.isActive);

  function renderOptions(group: FilterGroup) {
    return (
      <DropdownMenuRadioGroup aria-label={group.label} value={group.value}>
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
    );
  }

  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: A fieldset is for forms. */}
      <div
        role="group"
        aria-label={t("label")}
        className="-mr-2.5 hidden items-center @min-[800px]/tools:flex"
      >
        {isFiltered ? (
          <button
            type="button"
            onClick={() => onChange({ timeRange: "any", language: "auto" })}
            aria-label={t("clear")}
            title={t("clear")}
            className="mr-0.5 flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        ) : null}
        {groups.map((group) => {
          const selected =
            group.options.find((option) => option.value === group.value)
              ?.label ?? group.value;

          return (
            <DropdownMenu key={group.key}>
              <DropdownMenuTrigger
                aria-label={`${group.label}: ${selected}`}
                className={cn(
                  "group/filter flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[13px] whitespace-nowrap transition-colors hover:bg-hover hover:text-foreground data-[state=open]:bg-hover data-[state=open]:text-foreground",
                  group.isActive
                    ? "bg-selected font-medium text-selected-foreground hover:text-selected-foreground"
                    : "text-muted-foreground",
                )}
              >
                {group.key === "safeSearch"
                  ? `${group.label}: ${selected}`
                  : selected}
                <ChevronDown className="size-3.5 transition-transform duration-150 group-data-[state=open]/filter:rotate-180" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {renderOptions(group)}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        })}
      </div>

      {/* Phones and small windows have room for one button that opens all of
          them. The longest labels need the width given here. */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("label")}
            className="relative -mr-2.5 @min-[800px]/tools:hidden"
          >
            <SlidersHorizontal className="size-4.5" strokeWidth={1.75} />
            {isFiltered ? (
              <span className="absolute top-2 right-2 size-2 rounded-full bg-primary" />
            ) : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-60">
          {groups.map((group) => (
            <Fragment key={group.key}>
              <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
              {renderOptions(group)}
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
