"use client";

import { useTranslations } from "next-intl";
import { Tabs } from "radix-ui";
import { type ReactNode, useRef } from "react";

import { useSlidingMarker } from "@/components/ui/use-sliding-marker";
import type { SearchTab } from "@/features/search/types";

type SearchTabsProps = {
  tab: SearchTab;
  onTabChange: (tab: SearchTab) => void;
  trailingContent?: ReactNode;
};

const tabs = ["all", "images", "videos", "news"] as const;

export function SearchTabs({
  tab,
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
      className="flex items-center justify-between gap-4"
    >
      <Tabs.List ref={listRef} className="flex shrink-0 md:-ml-5">
        {tabs.map((item) => (
          <Tabs.Trigger
            key={item}
            value={item}
            className="group relative h-9 cursor-pointer rounded-xl px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground data-[state=active]:text-selected-foreground sm:px-4 md:first:px-5"
            // The results are not a Radix tab panel, so its generated id
            // would point to nothing.
            aria-controls={undefined}
          >
            {tab === item ? (
              <span
                data-marker=""
                className="absolute inset-y-0 left-0 w-full rounded-xl bg-selected transition-colors group-key-focus:bg-focus"
              />
            ) : null}
            <span className="relative">{t(item)}</span>
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {trailingContent}
    </Tabs.Root>
  );
}
