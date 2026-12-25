"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { SearchTab } from "@/features/search/types";
import { cn } from "@/lib/utils";

type SearchTabsProps = {
  tab: SearchTab;
  onTabChange: (tab: SearchTab) => void;
  trailingContent?: ReactNode;
};

export const searchTabTriggerClassName =
  "relative inline-flex h-10 cursor-pointer flex-none items-center justify-center gap-1.5 rounded-none border-0 px-0 pt-1 pb-3 text-sm sm:text-[15px] font-medium leading-none whitespace-nowrap text-[var(--text-soft-alt)] shadow-none outline-none ring-0 transition-colors hover:text-foreground focus-visible:border-transparent focus-visible:ring-0 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 data-[state=active]:z-10 data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none dark:text-muted-foreground dark:hover:text-foreground dark:data-[state=active]:text-white after:hidden [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

const tabGapClassName = "gap-2.5 min-[360px]:gap-3.5 sm:gap-8";

const tabs = ["all", "images", "videos", "news"] as const;

export function SearchTabs({
  tab,
  onTabChange,
  trailingContent,
}: SearchTabsProps) {
  const t = useTranslations("SearchTabs");

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => onTabChange(value as SearchTab)}
      className="min-w-0 w-full lg:w-auto"
    >
      <div
        className={cn(
          "flex min-h-10 w-full items-center overflow-x-auto overflow-y-hidden [scrollbar-width:none]",
          tabGapClassName,
        )}
      >
        <TabsList
          variant="line"
          className={cn(
            "min-h-10 shrink-0 justify-start rounded-none bg-transparent p-0",
            tabGapClassName,
          )}
        >
          {tabs.map((item) => (
            <TabsTrigger
              key={item}
              value={item}
              className={searchTabTriggerClassName}
              // The results are not a Radix tab panel, so its generated id
              // would point to nothing.
              aria-controls={undefined}
            >
              <span>{t(item)}</span>
              {tab === item ? (
                <span className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-foreground dark:bg-white" />
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
        {trailingContent}
      </div>
    </Tabs>
  );
}
