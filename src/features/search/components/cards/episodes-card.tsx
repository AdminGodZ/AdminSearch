"use client";

import { ChevronDown } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CardFooter,
  CardHeader,
  CardShell,
  ShowAllButton,
} from "@/features/search/components/cards/card-shell";
import {
  OfferButton,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import type { Episode, EpisodesCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

const FIRST_EPISODES = 4;

type Options = SiteOptions & { showThumbnails: boolean };

function Seasons({
  navigation,
  seasons,
}: {
  navigation: SuggestionNavigation;
  seasons: EpisodesCard["seasons"];
}) {
  const t = useTranslations("Search");
  const current = seasons.find(({ query }) => !query);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="-mr-2 h-8 gap-1.5 rounded-full bg-raised pr-2 pl-3 text-[13px]">
          {current?.name ?? t("seasons")}
          <ChevronDown
            aria-hidden="true"
            className="size-3.5 text-muted-foreground"
            strokeWidth={2}
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        {seasons.map((season) =>
          season.query ? (
            <DropdownMenuItem key={season.name} asChild>
              <QueryLink {...navigation} query={season.query}>
                {season.name}
              </QueryLink>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={season.name} className="font-medium">
              {season.name}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EpisodeRow({
  episode: { note, picture, services, text, title },
  showThumbnails,
  ...options
}: Options & { episode: Episode }) {
  const t = useTranslations("Search");

  return (
    <li className="flex gap-3.5 py-2.5">
      {picture && showThumbnails ? (
        <Image
          src={picture}
          alt=""
          width={128}
          height={72}
          unoptimized
          className="mt-0.5 aspect-video w-24 shrink-0 self-start rounded-lg object-cover sm:w-32"
        />
      ) : null}
      <div className="min-w-0 flex-1 sm:flex sm:gap-3.5">
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] leading-[1.375rem] font-medium text-pretty wrap-break-word">
            {title}
          </h3>
          {note ? (
            <p className="text-[13px] leading-5 text-muted-foreground">
              {note}
            </p>
          ) : null}
          {text ? (
            <p
              className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-pretty text-body"
              title={text}
            >
              {text}
            </p>
          ) : null}
        </div>
        {services.length ? (
          <div className="max-sm:mt-2">
            <OfferButton
              {...options}
              offers={services}
              label={t("watchLabel", { title })}
            >
              {t("watch")}
            </OfferButton>
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** The episodes of a season, with the services that have them. */
export function EpisodesCardPanel({
  card: { episodes, more, notes, seasons, title },
  navigation,
  ...options
}: Options & { card: EpisodesCard; navigation: SuggestionNavigation }) {
  const t = useTranslations("Search");
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const isLong = episodes.length > FIRST_EPISODES;

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader
        id={`${id}-title`}
        title={title}
        notes={notes.length ? notes : [t("episodes")]}
      >
        {seasons.length > 1 ? (
          <Seasons seasons={seasons} navigation={navigation} />
        ) : null}
      </CardHeader>

      <ol className="-mx-2 mt-3 rounded-2xl bg-raised px-4 py-1.5">
        {(isOpen ? episodes : episodes.slice(0, FIRST_EPISODES)).map(
          (episode) => (
            <EpisodeRow key={episode.title} episode={episode} {...options} />
          ),
        )}
      </ol>
      {isLong ? (
        <ShowAllButton
          count={episodes.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
        />
      ) : null}
      {more ? (
        <Button
          asChild
          variant="ghost"
          className={cn("mt-1 h-8 px-2.5 text-[13px]", !isLong && "ml-1.5")}
        >
          <QueryLink {...navigation} query={more}>
            {t("episodesAll")}
          </QueryLink>
        </Button>
      ) : null}

      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
