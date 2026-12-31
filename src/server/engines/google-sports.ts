// Reads what Google shows for teams, leagues, players and races: the matches
// that were and will be, one match in detail, tables, a calendar of races.
// All of it ends up in one card, in the order of the page.

import { toBadgeAddress } from "../../features/search/lib/badge-address.ts";
import type {
  SportsCard,
  SportsMatch,
  SportsPicture,
  SportsRace,
  SportsSection,
  SportsTeam,
} from "../../features/search/types.ts";
import { readMoment } from "./google-moment.ts";
import {
  type FindBadge,
  readSportsTable,
  shortText,
  TABLE_SELECTORS,
} from "./google-sports-tables.ts";
import {
  type AnyNode,
  type Document,
  type Element,
  elementAttr,
  elementText,
  isElement,
  matches,
  queryAll,
  queryOne,
  textWithout,
} from "./html.ts";
import { readPagePicture } from "./page-picture.ts";
import { readPictureTone } from "./picture-tone.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  ...TABLE_SELECTORS,
  cardSportsTitle:
    '.SwsxUd .GLbw8e, .torspo_view__table .tsp-ht, .DpA4Lb .Er8A7b, .HkImgb .ZLzG0d, [data-attrid="title"]',
  cardSportsSubtitle:
    '.SwsxUd .S2ILnf, .torspo_view__table .tsp-hst, .tsp-msus .tsp-ht, .DpA4Lb .Rcj6db, [data-attrid="subtitle"]',
  cardSportsLogo:
    ".SwsxUd img[id], .torspo_view__table img[id], .JPkQhe img[id], .msgBsd img[id], .KsRP6 img[id]",
  /** "All times are in Eastern Time" */
  cardSportsZone: ".K52ugc, .tsp-tz, .sBROid, .q3Zt6d",
  /** Has the language and the time zone of the page, "hl:en;tz:Europe/Zurich". */
  cardSportsContext: '[data-async-context*="tz:"]',
  /** The tabs that the matches are in, such as "UFC 335". */
  cardSportsTab: '.tsp-view [role="tab"][aria-selected="true"]',

  /** One match in a list. */
  cardMatch: "[data-df-match-mid]",
  matchStartAttribute: "data-start-time",
  cardMatchTeam: "tr:has([data-df-team-mid])",
  matchTeamAttribute: "data-df-team-mid",
  cardMatchTeamName: ".IeDtIc",
  cardMatchScore: ".imspo_mt__t-sc",
  cardMatchScoreNote: ".imspo_mt__tt-l",
  cardMatchLoser: ".imspo_mt__lt-t",
  cardMatchWinner: ".imspo_mt__triangle",
  cardMatchRedCard: "svg.imspo_mt__tri",
  cardMatchStage: ".imspo_mt__lg-st-co",
  cardMatchStatus: ".imspo_mt__match-status",
  cardMatchWhen: ".imspo_mt__cmd, .imspo_mt__ns-pm-s",
  cardMatchNote: ".imspo_mt__game-status",
  cardMatchLive: ".imso_li__live-ind-mask, .imso_mh__live-ind-mask",

  /** The match that was searched for. */
  cardLead: '[data-attrid="TLOsrpMatchHeader"]',
  cardLeadTeam: ".imso_mh__tnal-cont",
  cardLeadTeamName: ".imso_mh__tm-nm [aria-hidden]",
  cardLeadTeamDetail: ".imso_mh__tm-wlr",
  cardLeadScore: ".imso_mh__scr-it-ee, .imso_mh__l-tm-sc, .imso_mh__r-tm-sc",
  cardLeadLeague: ".imso-ln",
  cardLeadRound: ".COHso .yeY59, .imso_mh__lg-st-srs [aria-hidden]",
  cardLeadStatus:
    ".imso_mh__lv-m-stts-cont, .imso_mh__ft-mtch, .imso_mh__separator-status-line [aria-label]",
  cardLeadWhen:
    ".imso_mh__lr-dt-ds, .imso_mh__separator-status-line, .imso_mh__pst-m-stts-l > .imso-hide-overflow",
  cardLeadParts: ".imso_mh__score-sum table",
  cardLeadGoals: ".imso_gs__gs-cont",
  cardLeadCards: ".imso_gs__cs-cont",
  cardLeadSide: ".imso_gs__left-team, .imso_gs__right-team",
  cardLeadEvent: ".imso_gs__gs-r, .imso_gs__cs-r",

  /** Tennis: a row for each player with a number for each set. */
  cardSets: ".tsp-cd:has(.tsp-nm)",
  cardSetsPlayer: "tr:has(.tsp-nm)",
  cardSetsPlayerName: ".tsp-nd",
  cardSetsPlayerSeed: ".tsp-cs",
  cardSetsScore: ".tsp-st",
  cardSetsWinner: ".tsp-wi",
  /** Two fighters next to each other. */
  cardFight: ".tsp-cd:has(.tsp-fnsc)",
  cardFightName: ".tsp-fnsc .tsp-lhn",
  cardFightRecord: ".tsp-fnsc .tsp-w50.tsp-el",
  cardFightPicture: ".tsp-fhsc",
  cardFightWinner: ".tsp-wcmb",
  cardFightWhen: ".tsp-fds .tsp-cp",
  cardFightNote: ".tsp-fwds",
  cardFightStage: ".tsp-di",
  cardFightStatus: ".tsp-sts",

  cardRace: ".B4CIqb",
  cardRaceName: ".rQejmb",
  /** "Race · Mar 14, 11:00 AM · Bahrain International Circuit" */
  cardRaceDetails: ".CPYxhf",
};

/** Real pages have up to 8 blocks. */
const MAX_PARTS = 40;
const MAX_MATCHES = 12;
const MAX_RACES = 8;
const MAX_TABLES = 8;
const MAX_EVENTS = 12;
/** Google's page would get this badge from Google. */
const BADGE_WITH_ADDRESS = 'img[src*="/sports/logos/"]';
/** All pictures of a card together. */
const MAX_PICTURE_CHARS = 200_000;
const SEPARATOR = " · ";

type Selectors = typeof DEFAULTS;

type Context = {
  selectors: Selectors;
  findBadge: FindBadge;
  /** The moment that a text of Google means, if it is certain. */
  readStart: (text: string | undefined) => string | undefined;
};

function reader(parent: Document | Element) {
  return (selector: string) =>
    shortText(elementText(queryOne(parent, selector)))?.replace(
      /\s*·\s*/gu,
      " · ",
    );
}

/** Makes "Q3 · 03:22" of "Q3 - 03:22". */
function tidyStatus(status: string | undefined) {
  return status?.replace(/\s+-\s+/gu, " · ");
}

/** Makes "22–10" of "(22 - 10)", and "37–12–0, 1NC" of "37 - 12 - 0 , 1NC". */
function tidyRecord(record: string | undefined) {
  return record
    ?.replace(/^\((.*)\)$/u, "$1")
    .replace(/\s+-\s+/gu, "–")
    .replace(/\s+,/gu, ",");
}

function joined(parts: (string | undefined)[]) {
  return parts.filter(Boolean).join(" · ") || undefined;
}

/** Finds the pictures of teams and keeps each of them once. */
function createPictures(
  document: Document,
  html: string,
  { matchTeamAttribute }: Selectors,
) {
  const pictures: SportsPicture[] = [];
  let length = 0;

  const add = (image: Element | null): { badge?: number } => {
    const data = readPagePicture(html, image?.attribs.id)?.data;
    const address = data ?? toBadgeAddress(image?.attribs.src);
    if (!address) return {};
    const known = pictures.findIndex((picture) => picture.address === address);
    if (known >= 0) return { badge: known };
    if (length + address.length > MAX_PICTURE_CHARS) return {};
    length += address.length;
    const tone = data && readPictureTone(data);
    return { badge: pictures.push({ address, ...(tone && { tone }) }) - 1 };
  };

  const closestTeam = (image: Element) => {
    let node: AnyNode | null = image;
    while (node && !(isElement(node) && node.attribs[matchTeamAttribute])) {
      node = node.parent;
    }
    return node && isElement(node)
      ? node.attribs[matchTeamAttribute]
      : undefined;
  };
  const teamIn = (holder: Element) =>
    holder.attribs[matchTeamAttribute] ??
    queryOne(holder, `[${matchTeamAttribute}]`)?.attribs[matchTeamAttribute];

  // Sometimes only one of the places that show a team has its picture.
  let elsewhere: Map<string, Element> | undefined;
  const findElsewhere = (team: string) => {
    elsewhere ??= new Map(
      queryAll(document, `[${matchTeamAttribute}] img[id]`)
        .toReversed()
        .flatMap((image) => {
          const team = closestTeam(image);
          return team ? [[team, image] as const] : [];
        }),
    );
    return elsewhere.get(team) ?? null;
  };

  const findBadge: FindBadge = (holder) => {
    const own = add(queryOne(holder, "img[id]"));
    if (own.badge !== undefined) return own;
    const team = teamIn(holder);
    const same = team ? add(findElsewhere(team)) : own;
    return same.badge === undefined
      ? add(queryOne(holder, BADGE_WITH_ADDRESS))
      : same;
  };

  return { add, findBadge, pictures };
}

function asPair<T>(items: T[]): [T, T] | undefined {
  const [first, second] = items;
  return items.length === 2 && first && second ? [first, second] : undefined;
}

function readMatch(
  element: Element,
  { findBadge, selectors }: Context,
): SportsMatch | undefined {
  const read = reader(element);
  const rows = queryAll(element, selectors.cardMatchTeam);
  const loser = rows.findIndex((row) =>
    queryOne(row, selectors.cardMatchLoser),
  );
  const teams = asPair(
    rows.flatMap((row, index): SportsTeam[] => {
      const readTeam = reader(row);
      const name = readTeam(selectors.cardMatchTeamName);
      const score = textWithout(
        queryOne(row, selectors.cardMatchScore),
        selectors.cardMatchScoreNote,
      );
      const redCards = queryAll(row, selectors.cardMatchRedCard).length;
      const isWinner =
        queryOne(row, selectors.cardMatchWinner) !== null ||
        (loser >= 0 && loser !== index);

      return name
        ? [
            {
              name,
              ...findBadge(row),
              scores: score ? [score] : [],
              detail: readTeam(selectors.cardMatchScoreNote),
              ...(isWinner ? { isWinner } : {}),
              ...(redCards ? { redCards } : {}),
            },
          ]
        : [];
    }),
  );
  if (!teams) return undefined;

  const start = Date.parse(
    element.attribs[selectors.matchStartAttribute] ?? "",
  );
  const when = read(selectors.cardMatchWhen);
  const isLive = queryOne(element, selectors.cardMatchLive) !== null;
  const isOpen = !teams.some(({ scores }) => scores.length);
  // A match over several days is known by all of them: "26–30 Dec".
  const isExact = Number.isFinite(start) && !/\d\s?[–-]\s?\d/u.test(when ?? "");

  return {
    teams,
    ...(isExact ? { start: new Date(start).toISOString() } : { when }),
    // Google then writes "TBD" where the time would be.
    ...(isExact && isOpen && when && !/\d:\d\d/u.test(when)
      ? { isDayOnly: true as const }
      : {}),
    status: tidyStatus(read(selectors.cardMatchStatus)),
    ...(isLive ? { isLive } : {}),
    stage: read(selectors.cardMatchStage),
    note: read(selectors.cardMatchNote),
  };
}

function readParts(table: Element | null): SportsMatch["parts"] {
  const [head, ...body] = queryAll(table ?? [], "tr").map((row) =>
    queryAll(row, "th, td")
      .slice(1)
      .map((cell) => elementText(cell) ?? ""),
  );
  const scores = asPair(body);
  return head?.length && scores?.every(({ length }) => length === head.length)
    ? { names: head, scores }
    : undefined;
}

function readEvents(element: Element, selectors: Selectors) {
  return (
    [
      ["goal", selectors.cardLeadGoals],
      ["redCard", selectors.cardLeadCards],
    ] as const
  ).flatMap(([kind, selector]) =>
    queryAll(queryOne(element, selector) ?? [], selectors.cardLeadSide)
      .slice(0, 2)
      .flatMap((side, team) =>
        queryAll(side, selectors.cardLeadEvent).flatMap((event) => {
          const text = shortText(elementText(event));
          return text ? [{ kind, team: team as 0 | 1, text }] : [];
        }),
      ),
  );
}

function readLead(
  element: Element,
  { findBadge, readStart, selectors }: Context,
): SportsMatch | undefined {
  const read = reader(element);
  const scores = queryAll(element, selectors.cardLeadScore).map(
    (score) => elementText(score) ?? "",
  );
  const isLive = queryOne(element, selectors.cardMatchLive) !== null;
  const numbers = scores.map(Number);
  const teams = asPair(
    queryAll(element, selectors.cardLeadTeam).flatMap(
      (team, index): SportsTeam[] => {
        const readTeam = reader(team);
        const name =
          readTeam(selectors.cardLeadTeamName) ??
          readTeam(selectors.cardMatchTeamName);
        const isWinner =
          !isLive && (numbers[index] ?? 0) > (numbers[1 - index] ?? 0);

        return name
          ? [
              {
                name,
                ...findBadge(team),
                scores: scores[index] ? [scores[index]] : [],
                detail: tidyRecord(readTeam(selectors.cardLeadTeamDetail)),
                ...(isWinner ? { isWinner } : {}),
              },
            ]
          : [];
      },
    ),
  );
  if (!teams) return undefined;

  const status = read(selectors.cardLeadStatus);
  // "NFL · Feb 8, ’26", or below the status: "After extra timeJul 19, ’26"
  const when = isLive
    ? undefined
    : read(selectors.cardLeadWhen)
        ?.split(SEPARATOR)
        .at(-1)
        ?.replace(status ?? "", "")
        .trim();
  const start = readStart(when);
  const events = readEvents(element, selectors).slice(0, MAX_EVENTS);

  return {
    teams,
    ...(start ? { start } : when ? { when } : {}),
    status: tidyStatus(status),
    ...(isLive ? { isLive } : {}),
    stage: joined([
      read(selectors.cardLeadLeague),
      read(selectors.cardLeadRound)?.replace(/^\s*·\s*/u, ""),
    ]),
    parts: readParts(queryOne(element, selectors.cardLeadParts)),
    ...(events.length ? { events } : {}),
  };
}

function readSets(
  element: Element,
  { findBadge, selectors }: Context,
): SportsMatch | undefined {
  const read = reader(element);
  const teams = asPair(
    queryAll(element, selectors.cardSetsPlayer).flatMap((row): SportsTeam[] => {
      const readPlayer = reader(row);
      const name = readPlayer(selectors.cardSetsPlayerName);
      const isWinner = queryOne(row, selectors.cardSetsWinner) !== null;

      return name
        ? [
            {
              name,
              ...findBadge(row),
              // Small numbers next to a set are the points of its tie-break.
              scores: queryAll(row, selectors.cardSetsScore).flatMap(
                (set) => textWithout(set, "sup") ?? [],
              ),
              detail: readPlayer(selectors.cardSetsPlayerSeed),
              ...(isWinner ? { isWinner } : {}),
            },
          ]
        : [];
    }),
  );

  return (
    teams && {
      teams,
      status: read(selectors.cardFightStatus),
      stage: read(selectors.cardFightStage),
    }
  );
}

function readFight(
  element: Element,
  { findBadge, readStart, selectors }: Context,
): SportsMatch | undefined {
  const read = reader(element);
  const records = queryAll(element, selectors.cardFightRecord);
  const pictures = queryAll(element, selectors.cardFightPicture);
  const teams = asPair(
    queryAll(element, selectors.cardFightName).flatMap(
      (fighter, index): SportsTeam[] => {
        const name = shortText(textWithout(fighter, "script"));
        const picture = pictures[index];
        const isWinner =
          !!picture && queryOne(picture, selectors.cardFightWinner) !== null;

        return name
          ? [
              {
                name,
                ...(picture ? findBadge(picture) : {}),
                scores: [],
                detail: tidyRecord(shortText(elementText(records[index]))),
                ...(isWinner ? { isWinner } : {}),
              },
            ]
          : [];
      },
    ),
  );
  if (!teams) return undefined;

  const when = read(selectors.cardFightWhen);
  const start = readStart(when);

  return {
    teams,
    ...(start ? { start } : { when }),
    status: read(selectors.cardFightStatus),
    stage: read(selectors.cardFightStage),
    note: read(selectors.cardFightNote),
  };
}

function readRace(
  document: Document,
  element: Element,
  { findBadge, readStart, selectors }: Context,
): SportsRace | undefined {
  const read = reader(element);
  const name = read(selectors.cardRaceName);
  if (!name) return undefined;

  const [stage, when, place] =
    read(selectors.cardRaceDetails)?.split(SEPARATOR) ?? [];
  const start = readStart(when);
  const results = queryOne(element, selectors.cardTable);
  const podium =
    results && readSportsTable(document, results, selectors, () => ({}));

  return {
    name,
    ...findBadge(element),
    ...(start ? { start } : { when }),
    stage,
    place,
    ...(podium ? { podium: podium.rows.slice(0, 3) } : {}),
  };
}

/**
 * The blocks that are in no other one: tables in the others are the results of
 * a race, or how a match went.
 */
function findParts(document: Document, selectors: Selectors) {
  const { cardFight, cardLead, cardMatch, cardRace, cardSets, cardTable } =
    selectors;
  const all = queryAll(
    document,
    [cardLead, cardMatch, cardSets, cardFight, cardRace, cardTable].join(", "),
  );
  const known = new Set<AnyNode>(all);

  return all
    .filter((element) => {
      let node = element.parent;
      while (node && !known.has(node)) node = node.parent;
      return !node;
    })
    .slice(0, MAX_PARTS);
}

/** The sports card of a page, or undefined if the page has nothing for it. */
export function readGoogleSports(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
  now = new Date(),
): SportsCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const { cardFight, cardLead, cardMatch, cardRace, cardSets } = selectors;
  const parts = findParts(document, selectors);
  if (!parts.length) return undefined;

  const { add, findBadge, pictures } = createPictures(
    document,
    html,
    selectors,
  );
  const settings = new URLSearchParams(
    elementAttr(
      queryOne(document, selectors.cardSportsContext),
      "data-async-context",
    )
      ?.replaceAll(";", "&")
      .replaceAll(":", "="),
  );
  const language = settings.get("hl");
  const zone = settings.get("tz");
  const context: Context = {
    selectors,
    findBadge,
    readStart: (text) =>
      text && language && zone
        ? readMoment(text, { language, zone }, now)
        : undefined,
  };

  const sections: SportsSection[] = [];
  const section = <Kind extends SportsSection["kind"]>(kind: Kind) =>
    sections.find(
      (known): known is SportsSection & { kind: Kind } => known.kind === kind,
    );
  const addMatch = (match: SportsMatch | undefined, isLead = false) => {
    if (!match) return;
    let list = section("matches");
    if (!list) {
      list = { kind: "matches", matches: [] };
      sections.push(list);
    }
    if (isLead) list.lead ??= match;
    else if (list.matches.length < MAX_MATCHES) list.matches.push(match);
  };

  for (const part of parts) {
    if (matches(part, cardLead)) {
      addMatch(readLead(part, context), true);
    } else if (matches(part, cardMatch)) {
      addMatch(readMatch(part, context));
    } else if (matches(part, cardSets)) {
      addMatch(readSets(part, context));
    } else if (matches(part, cardFight)) {
      addMatch(readFight(part, context));
    } else if (matches(part, cardRace)) {
      const race = readRace(document, part, context);
      const list = section("races");
      if (race && !list) sections.push({ kind: "races", races: [race] });
      else if (race && list && list.races.length < MAX_RACES) {
        list.races.push(race);
      }
    } else if (sections.length < MAX_TABLES) {
      const table = readSportsTable(document, part, selectors, findBadge);
      if (table?.rows.length) sections.push(table);
    }
  }
  if (!sections.length) return undefined;

  const read = reader(document);
  const heading = queryOne(document, selectors.cardSportsTitle);
  const list = section("matches");
  if (list) {
    list.title = joined(
      // "Sat" and "Jul 11" are below each other.
      queryAll(document, selectors.cardSportsTab).map((tab) =>
        textWithout(tab, "script"),
      ),
    );
  }
  const isInWords = sections.some(
    (known) =>
      (known.kind === "races" && known.races.some(({ start }) => !start)) ||
      (known.kind === "matches" &&
        [known.lead, ...known.matches].some(
          (match) => match && !match.start && /\d:\d\d/u.test(match.when ?? ""),
        )),
  );

  const isLive = sections.some(
    (known) =>
      known.kind === "matches" &&
      [known.lead, ...known.matches].some((match) => match?.isLive),
  );

  return {
    kind: "sports",
    title: shortText(
      elementAttr(heading, "aria-label") ?? elementText(heading),
    ),
    subtitle: read(selectors.cardSportsSubtitle),
    ...add(queryOne(document, selectors.cardSportsLogo)),
    pictures,
    sections,
    ...(isInWords ? { zone: read(selectors.cardSportsZone) } : {}),
    ...(isLive ? { asOf: now.toISOString() } : {}),
  };
}
