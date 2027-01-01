"use client";

import { useTranslations } from "next-intl";
import { Tabs } from "radix-ui";
import { type ReactNode, useRef, ViewTransition } from "react";

import { useSlidingMarker } from "@/components/ui/use-sliding-marker";
import type { SearchTab } from "@/features/search/types";
import { cn } from "@/lib/utils";

type SearchTabsProps = {
  tab: SearchTab;
  onTabChange: (tab: SearchTab) => void;
  className?: string;
  trailingContent?: ReactNode;
};

const tabs = ["all", "images", "videos", "news"] as const;

export function SearchTabs({
  tab,
  className,
  onTabChange,
  trailingContent,
}: SearchTabsProps) {
  const t = useTranslations("SearchTabs");
  const listRef = useRef<HTMLDivElement>(null);
  useSlidingMarker(listRef, tab);

  return (
    <Tabs.Root
      value={tab}
      onValueChange={(value) => onTabChange(value as SearchTab)}
      // The arrow keys only move over the tabs. Each one is a search.
      activationMode="manual"
      className={cn("flex items-center gap-4", className)}
    >
      <ViewTransition name="search-tabs" share="travel" default="none">
        <Tabs.List ref={listRef} className="flex shrink-0">
          {tabs.map((item) => (
            <Tabs.Trigger
              key={item}
              value={item}
              className="group relative h-7.5 cursor-pointer rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors before:absolute before:inset-x-0 before:-inset-y-1.5 hover:text-foreground data-[state=active]:text-selected-foreground"
              // The results are not a Radix tab panel, so its generated id
              // would point to nothing.
              aria-controls={undefined}
            >
              {tab === item ? (
                <span
                  data-marker=""
                  className="absolute inset-y-0 left-0 w-full rounded-full bg-selected transition-colors group-key-focus:bg-focus"
                />
              ) : null}
              <span className="relative">{t(item)}</span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      </ViewTransition>
      {trailingContent}
    </Tabs.Root>
  );
}
