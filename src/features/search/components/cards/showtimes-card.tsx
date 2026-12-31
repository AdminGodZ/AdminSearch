"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type { Cinema, ShowtimesCard } from "@/features/search/types";

const FIRST_CINEMAS = 4;

function CinemaRow({
  cinema: { name, note, shows },
  navigation,
}: {
  cinema: Cinema;
  navigation: SuggestionNavigation;
}) {
  const locale = useLocale();

  return (
    <li className="py-2.5">
      <h3 className="text-[15px] leading-[1.375rem] font-medium wrap-break-word">
        <QueryLink
          {...navigation}
          query={name}
          className="decoration-1 underline-offset-3 hover:underline"
        >
          {name}
        </QueryLink>
      </h3>
      {note ? (
        <p className="text-[13px] leading-5 text-pretty text-muted-foreground">
          {note}
        </p>
      ) : null}
      {shows.map(({ notes, times }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: The shows of a day never change.
        <div key={index} className="mt-1.5">
          {notes.length ? (
            <p className="mb-1 text-xs leading-[1.125rem] text-pretty text-muted-foreground">
              {notes.join(" · ")}
            </p>
          ) : null}
          <ul className="flex flex-wrap gap-1.5">
            {times.map((time) => (
              <li
                key={time}
                className="rounded-full bg-muted px-2.5 text-[13px] leading-7 tabular-nums"
              >
                {localizeTimes(time, locale)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </li>
  );
}

/** When the cinemas nearby show a film, day by day. */
export function ShowtimesCardPanel({
  card: { days, place, title },
  navigation,
}: {
  card: ShowtimesCard;
  navigation: SuggestionNavigation;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const [selected, setSelected] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const cinemas = days[selected]?.cinemas ?? [];

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader
        id={`${id}-title`}
        title={title}
        notes={[t("showtimes"), place]}
      />

      {days.length > 1 ? (
        <ul
          aria-label={t("showtimesDays")}
          className="-mx-5 mt-3 flex gap-0.5 overflow-x-auto px-3 [scrollbar-width:none]"
        >
          {days.map(({ name }, index) => (
            <li key={name}>
              <button
                type="button"
                aria-pressed={index === selected}
                onClick={() => setSelected(index)}
                className="h-9 cursor-pointer rounded-full px-3 text-[13px] whitespace-nowrap text-muted-foreground transition-colors hover:bg-hover hover:text-foreground aria-pressed:bg-accent aria-pressed:font-medium aria-pressed:text-foreground"
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <ul className="-mx-2 mt-2 rounded-2xl bg-raised px-4 py-1.5">
        {(isOpen ? cinemas : cinemas.slice(0, FIRST_CINEMAS)).map((cinema) => (
          <CinemaRow
            key={`${cinema.name} ${cinema.note}`}
            cinema={cinema}
            navigation={navigation}
          />
        ))}
      </ul>
      {cinemas.length > FIRST_CINEMAS ? (
        <ShowAllButton
          count={cinemas.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
        />
      ) : null}

      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
