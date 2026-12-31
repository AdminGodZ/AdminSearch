"use client";

import { useLocale, useTranslations } from "next-intl";
import { Tabs } from "radix-ui";
import { useId, useRef, useState } from "react";

import { useSlidingMarker } from "@/components/ui/use-sliding-marker";
import {
  CardFooter,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import { SportsBadge } from "@/features/search/components/cards/sports-badge";
import {
  SportsMatches,
  SportsRaces,
} from "@/features/search/components/cards/sports-matches";
import { SportsTableView } from "@/features/search/components/cards/sports-table";
import { useIsBrowser } from "@/features/search/lib/match-time";
import type {
  SportsCard,
  SportsPicture,
  SportsSection,
} from "@/features/search/types";

/** The matches, tables and races of a team, a player or a competition. */
export function SportsCardPanel({ card }: { card: SportsCard }) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const isBrowser = useIsBrowser();
  const id = useId();
  const { asOf, pictures, sections, subtitle, title, zone } = card;
  const [first] = sections;
  const nameOf = (section: SportsSection) =>
    section.kind === "matches"
      ? t("sportsMatches")
      : section.kind === "races"
        ? t("sportsRaces")
        : (section.title ?? t("sportsTable"));
  const note =
    sections.length === 1 && first && "title" in first
      ? first.title
      : undefined;

  return (
    <CardShell labelledBy={`${id}-title`}>
      <header className="flex items-center gap-3">
        {card.badge === undefined ? null : (
          <SportsBadge
            badge={card.badge}
            className="size-10 rounded-lg"
            name={title ?? ""}
            pictures={pictures}
          />
        )}
        <div className="min-w-0">
          <h2
            id={`${id}-title`}
            className="text-[17px] leading-6 font-medium tracking-[-0.006em] text-balance wrap-break-word"
          >
            {title ?? t("sportsMatches")}
          </h2>
          {subtitle || note ? (
            <p className="text-[13px] leading-5 text-pretty text-muted-foreground">
              {[subtitle, note].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </div>
      </header>

      {sections.length > 1 ? (
        <Sections
          label={title ?? t("sportsMatches")}
          nameOf={nameOf}
          pictures={pictures}
          sections={sections}
        />
      ) : first ? (
        <div className="mt-3">
          <Section pictures={pictures} section={first} />
        </div>
      ) : null}

      <CardFooter
        notes={[
          asOf && isBrowser
            ? t("sportsAsOf", {
                time: new Intl.DateTimeFormat(locale, {
                  hour: "numeric",
                  minute: "2-digit",
                }).format(new Date(asOf)),
              })
            : undefined,
          zone,
          t("cardsBy"),
        ]}
      />
    </CardShell>
  );
}

function Section({
  pictures,
  section,
}: {
  pictures: SportsPicture[];
  section: SportsSection;
}) {
  switch (section.kind) {
    case "matches":
      return <SportsMatches pictures={pictures} section={section} />;
    case "races":
      return <SportsRaces pictures={pictures} races={section.races} />;
    case "table":
      return <SportsTableView pictures={pictures} table={section} />;
  }
}

function Sections({
  label,
  nameOf,
  pictures,
  sections,
}: {
  label: string;
  nameOf: (section: SportsSection) => string;
  pictures: SportsPicture[];
  sections: SportsSection[];
}) {
  const [selected, setSelected] = useState("0");
  const listRef = useRef<HTMLDivElement>(null);
  useSlidingMarker(listRef, selected);

  return (
    <Tabs.Root value={selected} onValueChange={setSelected} className="mt-3">
      <div className="-mx-5 overflow-x-auto overscroll-x-contain px-5 [scrollbar-width:none]">
        <Tabs.List
          ref={listRef}
          aria-label={label}
          className="-ml-3 flex w-max gap-0.5"
        >
          {sections.map((section, index) => (
            <Tabs.Trigger
              // biome-ignore lint/suspicious/noArrayIndexKey: The sections of a card never change.
              key={index}
              value={String(index)}
              className="group relative h-8 cursor-pointer rounded-lg px-3 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors [--focus-fill:transparent] hover:text-foreground data-[state=active]:text-selected-foreground"
            >
              {selected === String(index) ? (
                <span
                  data-marker=""
                  className="absolute inset-y-0 left-0 w-full rounded-lg bg-selected transition-colors group-key-focus:bg-focus"
                />
              ) : null}
              <span className="relative">{nameOf(section)}</span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      </div>
      {sections.map((section, index) => (
        <Tabs.Content
          // biome-ignore lint/suspicious/noArrayIndexKey: The sections of a card never change.
          key={index}
          value={String(index)}
          className="mt-3 outline-none"
        >
          <Section pictures={pictures} section={section} />
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
