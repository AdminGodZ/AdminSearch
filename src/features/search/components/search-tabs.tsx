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
      <Tabs.List ref={listRef} className="flex shrink-0 gap-5 sm:gap-6">
        {tabs.map((item) => (
          <Tabs.Trigger
            key={item}
            value={item}
            className="group relative h-11 cursor-pointer text-sm font-medium text-muted-foreground transition-colors [--focus-fill:transparent] hover:text-foreground data-[state=active]:text-foreground"
            // The results are not a Radix tab panel, so its generated id
            // would point to nothing.
            aria-controls={undefined}
          >
            <span className="-mx-2.5 rounded-full px-2.5 py-1.5 transition-colors group-key-focus:bg-focus">
              {t(item)}
            </span>
            {tab === item ? (
              <span
                data-marker=""
                className="absolute bottom-0 left-0 h-0.5 w-full rounded-full bg-foreground"
              />
            ) : null}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {trailingContent}
    </Tabs.Root>
  );
}
