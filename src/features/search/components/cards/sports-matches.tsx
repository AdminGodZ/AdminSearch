"use client";

import { useLocale, useTranslations } from "next-intl";

import { SportsBadge } from "@/features/search/components/cards/sports-badge";
import { describeStart, useIsBrowser } from "@/features/search/lib/match-time";
import { localizeTimes } from "@/features/search/lib/time-zone";
import type {
  SportsMatch,
  SportsPicture,
  SportsRace,
  SportsSection,
  SportsTeam,
} from "@/features/search/types";
import { cn } from "@/lib/utils";

/** A longer addition to a name, such as "Target 201", needs its own line. */
const SHORT_DETAIL = 3;

/** The day and the time of a match, as the reader would say them. */
function useStart({
  isDayOnly,
  start,
  when,
}: Pick<SportsMatch, "isDayOnly" | "start" | "when">) {
  const t = useTranslations("Search");
  const locale = useLocale();
  const isBrowser = useIsBrowser();

  if (!start) return { day: when && localizeTimes(when, locale) };

  const { day, time } = describeStart(start, locale);
  return {
    day,
    time: isDayOnly ? t("sportsTimeOpen") : time,
    // The server guesses the time zone. That only keeps the space free.
    className: isBrowser ? undefined : "invisible",
  };
}

function LiveStatus({ children }: { children?: string }) {
  const t = useTranslations("Search");

  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-fall">
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 animate-pulse rounded-full bg-fall"
      />
      {children ?? t("sportsLive")}
    </span>
  );
}

function RedCards({ count }: { count: number }) {
  const t = useTranslations("Search");

  return (
    <span className="ml-1.5 inline-flex gap-0.5 align-[-1px]">
      <span className="sr-only">{t("sportsRedCards", { count })}</span>
      {Array.from({ length: count }, (_, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: The cards are all the same.
          key={index}
          aria-hidden="true"
          className="h-3 w-2 rounded-[2px] bg-fall"
        />
      ))}
    </span>
  );
}

function isDecided({ teams }: SportsMatch) {
  return teams.some(({ isWinner }) => isWinner);
}

function TeamRow({
  isLoser,
  isTall,
  pictures,
  team: { badge, detail, isWinner, name, redCards, scores },
}: {
  isLoser: boolean;
  isTall: boolean;
  pictures: SportsPicture[];
  team: SportsTeam;
}) {
  const t = useTranslations("Search");
  const isShort = (detail?.length ?? 0) <= SHORT_DETAIL;

  return (
    <li
      className={cn(
        "flex min-h-7 items-center gap-2.5 text-sm leading-5",
        isLoser && "text-muted-foreground",
        isWinner && "font-medium",
      )}
    >
      <SportsBadge
        badge={badge}
        name={name}
        pictures={pictures}
        className={isTall ? "size-9 rounded-full" : undefined}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center">
          <span className="truncate" title={name}>
            {name}
          </span>
          {detail && isShort ? (
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              {detail}
            </span>
          ) : null}
          {redCards ? <RedCards count={redCards} /> : null}
          {isWinner ? (
            <span className="sr-only"> ({t("sportsWinner")})</span>
          ) : null}
        </span>
        {detail && !isShort ? (
          <span className="block text-xs leading-4 font-normal text-muted-foreground">
            {detail}
          </span>
        ) : null}
      </span>
      {scores.length ? (
        <span className="flex shrink-0 gap-1 tabular-nums">
          {scores.map((score, index) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: Sets have the same score.
              key={index}
              className="min-w-5 text-right"
            >
              {score}
            </span>
          ))}
        </span>
      ) : null}
    </li>
  );
}

function Match({
  match,
  pictures,
}: {
  match: SportsMatch;
  pictures: SportsPicture[];
}) {
  const { isLive, note, stage, status, teams } = match;
  const { className, day, time } = useStart(match);
  const isOpen = !status && !teams.some(({ scores }) => scores.length);
  const isTall = teams.every(({ detail, scores }) => detail && !scores.length);

  return (
    <li className="flex flex-col justify-center rounded-2xl bg-raised px-3.5 py-2.5">
      {stage ? (
        <p
          className="truncate text-xs leading-5 text-muted-foreground"
          title={stage}
        >
          {stage}
        </p>
      ) : null}
      <div className="flex items-center gap-3">
        <ul className={cn("min-w-0 flex-1", isTall && "space-y-1.5 py-1")}>
          {teams.map((team, index) => (
            <TeamRow
              // biome-ignore lint/suspicious/noArrayIndexKey: Both can be called "TBD".
              key={index}
              team={team}
              isLoser={isDecided(match) && !team.isWinner}
              isTall={isTall}
              pictures={pictures}
            />
          ))}
        </ul>
        {status || day ? (
          <p className="w-[4.75rem] shrink-0 text-right text-xs leading-[1.125rem] text-muted-foreground">
            {isLive ? (
              <LiveStatus>{status}</LiveStatus>
            ) : (
              <>
                {status ? (
                  <span className="block font-medium text-foreground">
                    {status}
                  </span>
                ) : null}
                <span className={cn("block", className)}>{day}</span>
                {isOpen && time ? (
                  <span
                    className={cn(
                      "block font-medium text-foreground",
                      className,
                    )}
                  >
                    {time}
                  </span>
                ) : null}
              </>
            )}
          </p>
        ) : null}
      </div>
      {note ? (
        <p className="mt-0.5 text-xs leading-5 text-body">{note}</p>
      ) : null}
    </li>
  );
}

function LeadTeam({
  pictures,
  team: { badge, detail, name },
}: {
  pictures: SportsPicture[];
  team: SportsTeam;
}) {
  return (
    <div className="flex min-w-0 flex-col items-center text-center">
      <SportsBadge
        badge={badge}
        name={name}
        pictures={pictures}
        className="size-12 text-xl"
      />
      <p className="mt-1.5 text-[15px] leading-5 font-medium text-balance wrap-break-word">
        {name}
      </p>
      {detail ? (
        <p className="text-xs leading-5 text-muted-foreground">{detail}</p>
      ) : null}
    </div>
  );
}

/** The match that was searched for, with all that is known about it. */
function LeadMatch({
  match,
  pictures,
}: {
  match: SportsMatch;
  pictures: SportsPicture[];
}) {
  const t = useTranslations("Search");
  const { events, isLive, note, parts, stage, status, teams } = match;
  const [home, away] = teams;
  const { className, day, time } = useStart(match);
  const hasScore = teams.every(({ scores }) => scores.length);

  return (
    <div className="rounded-2xl bg-raised px-4 pt-3 pb-4">
      {stage ? (
        <p className="text-center text-[13px] leading-5 text-pretty text-muted-foreground">
          {stage}
        </p>
      ) : null}
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-x-3 sm:gap-x-6">
        <LeadTeam team={home} pictures={pictures} />
        <div className="self-center text-center">
          {hasScore ? (
            <p className="text-[34px] leading-[42px] tracking-[-0.03em] tabular-nums sm:text-[40px] sm:leading-[48px]">
              {[home, away].map(({ isWinner, name, scores }, index) => (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: Both can be called "TBD".
                  key={index}
                >
                  {index ? (
                    <span className="mx-2 text-muted-foreground">–</span>
                  ) : null}
                  <span
                    className={cn(
                      isDecided(match) && !isWinner && "text-muted-foreground",
                    )}
                  >
                    <span className="sr-only">{name}: </span>
                    {scores.join(" ")}
                  </span>
                </span>
              ))}
            </p>
          ) : (
            <p
              className={cn(
                "text-[28px] leading-9 tracking-[-0.03em]",
                className,
              )}
            >
              {time ?? t("sportsVersus")}
            </p>
          )}
          <p className="text-[13px] leading-5 text-muted-foreground">
            {isLive ? (
              <LiveStatus>{status}</LiveStatus>
            ) : (
              <>
                {status ? <span className="block">{status}</span> : null}
                <span className={className}>{day}</span>
              </>
            )}
          </p>
        </div>
        <LeadTeam team={away} pictures={pictures} />
      </div>

      {events?.length ? (
        <div className="mt-4 grid grid-cols-2 gap-x-8 text-[13px] leading-5 text-body sm:px-4">
          {teams.map((team, index) => (
            <ul
              // biome-ignore lint/suspicious/noArrayIndexKey: Both can be called "TBD".
              key={index}
              aria-label={team.name}
              className={cn(index === 1 && "text-right")}
            >
              {events
                .filter((event) => event.team === index)
                .map(({ kind, text }) => (
                  <li key={`${kind} ${text}`}>
                    <span className="sr-only">
                      {t(kind === "goal" ? "sportsGoal" : "sportsRedCard")}:{" "}
                    </span>
                    {kind === "redCard" ? (
                      <span
                        aria-hidden="true"
                        className="mr-1.5 inline-block h-3 w-2 rounded-[2px] bg-fall align-[-1px]"
                      />
                    ) : null}
                    {text}
                  </li>
                ))}
            </ul>
          ))}
        </div>
      ) : null}

      {parts ? (
        <div className="-mx-4 mt-4 overflow-x-auto px-4 [scrollbar-width:none]">
          <table className="w-full text-[13px] leading-6 tabular-nums">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="text-left font-normal">
                  <span className="sr-only">{t("sportsTeam")}</span>
                </th>
                {parts.names.map((name, index) => (
                  <th
                    // biome-ignore lint/suspicious/noArrayIndexKey: The parts of a match never change.
                    key={index}
                    scope="col"
                    className="w-9 text-right font-normal"
                  >
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {teams.map((team, row) => (
                <tr
                  // biome-ignore lint/suspicious/noArrayIndexKey: Both can be called "TBD".
                  key={row}
                >
                  <th scope="row" className="text-left font-normal">
                    {team.name}
                  </th>
                  {parts.scores[row]?.map((score, index) => (
                    <td
                      // biome-ignore lint/suspicious/noArrayIndexKey: The parts of a match never change.
                      key={index}
                      className="text-right text-muted-foreground last:font-medium last:text-foreground"
                    >
                      {score}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {note ? (
        <p className="mt-3 text-center text-[13px] leading-5 text-body">
          {note}
        </p>
      ) : null}
    </div>
  );
}

export function SportsMatches({
  pictures,
  section: { lead, matches },
}: {
  pictures: SportsPicture[];
  section: SportsSection & { kind: "matches" };
}) {
  return (
    <div className="-mx-2 space-y-2">
      {lead ? <LeadMatch match={lead} pictures={pictures} /> : null}
      {matches.length ? (
        <ul
          className={cn("grid gap-2", matches.length > 1 && "sm:grid-cols-2")}
        >
          {matches.map((match, index) => (
            <Match
              // biome-ignore lint/suspicious/noArrayIndexKey: The same teams can meet twice.
              key={index}
              match={match}
              pictures={pictures}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Race({
  pictures,
  race,
}: {
  pictures: SportsPicture[];
  race: SportsRace;
}) {
  const { badge, name, place, podium, stage } = race;
  const { className, day, time } = useStart(race);

  return (
    <li className="rounded-2xl bg-raised px-3.5 py-3">
      <div className="flex items-start gap-3">
        <SportsBadge
          badge={badge}
          name={name}
          pictures={pictures}
          className="mt-0.5 size-7"
        />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-5 font-medium">{name}</p>
          <p className="text-xs leading-[1.125rem] text-pretty text-muted-foreground">
            {[stage, place].filter(Boolean).join(" · ")}
          </p>
        </div>
        <p
          className={cn(
            "max-w-28 shrink-0 text-right text-[13px] leading-5 text-body",
            className,
          )}
        >
          {[day, podium ? undefined : time].filter(Boolean).join(", ")}
        </p>
      </div>
      {podium?.length ? (
        <ol className="mt-2 pl-10 text-[13px] leading-6 tabular-nums">
          {podium.map(({ cells, name: driver, rank }) => (
            <li key={driver} className="flex gap-2">
              <span className="w-3 text-muted-foreground">{rank}</span>
              <span className="min-w-0 flex-1 truncate">{driver}</span>
              <span className="text-muted-foreground">{cells[0]}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </li>
  );
}

export function SportsRaces({
  pictures,
  races,
}: {
  pictures: SportsPicture[];
  races: SportsRace[];
}) {
  return (
    <ul className="-mx-2 space-y-2">
      {races.map((race, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: A circuit can have two races.
        <Race key={index} race={race} pictures={pictures} />
      ))}
    </ul>
  );
}
