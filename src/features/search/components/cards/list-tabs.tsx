"use client";

import { ArrowUpRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { Tabs } from "radix-ui";
import { type ReactNode, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useSlidingMarker } from "@/components/ui/use-sliding-marker";
import {
  external,
  hrefOf,
  SiteLogo,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import type { SourcedList } from "@/features/search/types";

export type ListTab = SourcedList & { content: ReactNode };

/** The lists of several sites, one at a time. */
export function ListTabs({
  tabs,
  ...options
}: SiteOptions & { tabs: ListTab[] }) {
  const t = useTranslations("Search");
  const [selected, setSelected] = useState("0");
  const listRef = useRef<HTMLDivElement>(null);
  useSlidingMarker(listRef, selected);

  const contentOf = ({ content, source }: ListTab) => (
    <>
      {content}
      {source ? <MoreLink source={source} {...options} /> : null}
    </>
  );
  const [first, ...others] = tabs;
  if (!first) return null;
  if (!others.length) return <div className="mt-3">{contentOf(first)}</div>;

  return (
    <Tabs.Root value={selected} onValueChange={setSelected} className="mt-3">
      <div className="-mx-5 overflow-x-auto overscroll-x-contain px-5 [scrollbar-width:none]">
        <Tabs.List
          ref={listRef}
          aria-label={t("cardsSites")}
          className="-ml-2 flex w-max gap-0.5"
        >
          {tabs.map(({ source, title }, index) => (
            <Tabs.Trigger
              // biome-ignore lint/suspicious/noArrayIndexKey: The lists of a card never change.
              key={index}
              value={String(index)}
              className="group relative flex h-9 cursor-pointer items-center rounded-full px-2.5 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors [--focus-fill:transparent] hover:text-foreground data-[state=active]:text-selected-foreground"
            >
              {selected === String(index) ? (
                <span
                  data-marker=""
                  className="absolute inset-y-0 left-0 w-full rounded-full bg-selected transition-colors group-key-focus:bg-focus"
                />
              ) : null}
              <span className="relative flex items-center gap-2">
                {source ? (
                  <SiteLogo
                    offer={source}
                    {...options}
                    className="size-5 rounded-[5px] p-0"
                  />
                ) : null}
                {source?.page.site ?? title}
              </span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      </div>
      {tabs.map((tab, index) => (
        <Tabs.Content
          // biome-ignore lint/suspicious/noArrayIndexKey: The lists of a card never change.
          key={index}
          value={String(index)}
          className="mt-2.5 outline-none"
        >
          {contentOf(tab)}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}

/** Leads to the rest of a list on the site that made it. */
function MoreLink({
  openInNewTab,
  source: { page },
}: SiteOptions & { source: NonNullable<SourcedList["source"]> }) {
  const t = useTranslations("Search");
  const href = hrefOf(page);

  return href ? (
    <Button
      asChild
      variant="ghost"
      className="mt-1 ml-1.5 h-8 gap-1 px-2.5 text-[13px]"
    >
      <a href={href} {...external(openInNewTab)}>
        {t("cardsMoreOn", { site: page.site })}
        <ArrowUpRight
          aria-hidden="true"
          className="size-3.5 text-muted-foreground"
          strokeWidth={2}
        />
      </a>
    </Button>
  ) : null;
}
