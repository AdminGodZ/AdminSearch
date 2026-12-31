// Reads the tables that Google shows for a league, a team, a race or a
// player. There are many kinds, all with a class of their own, but they are
// built alike: a row of headings, then rows with a rank, a name and values.

import type {
  SportsForm,
  SportsSection,
  SportsTable,
} from "../../features/search/types.ts";
import { clampText } from "./fields.ts";
import {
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

/** Can be overridden in config/google.json. */
export const TABLE_SELECTORS = {
  cardTable:
    '.Jzru1c, .r3owqb, .oO6Und, .vBY3Je, .yTubE, [data-attrid="AthleteOsrpStatsCard"] table, .tsp-tbl:has(.tsp-tln)',
  cardTableRow: 'tr, [role="row"]',
  cardTableCell:
    'th, td, [role="columnheader"], [role="rowheader"], [role="cell"]',
  /** What a label is short for, next to the label. */
  cardTableSpoken: ".YCyuEf, .hvx1Yb",
  /** The name of a row; without it the first cell is the name. */
  cardTableName:
    ".hsKSJe, .ZGJr9, .rmeS8c > :first-child, .iejCBc, .DUcjyc, .tsp-tln > :first-child",
  cardTableDetail: ".hwBhsc, .AT5qKf, .tsp-tln > :nth-child(2)",
  /** The rank, where it is in the same cell as the name. */
  cardTableRank: ".vvsCdc",
  cardTableMain: ".K7J2Cb, .OTzBnc",
  cardTableMarked: ".ivCkGf, :has(.QcQ58)",
  cardTableForm: '[aria-labelledby^="l5l-"]',
  /** A heading in front of the table, such as "Group A". */
  cardTableHeading: '.OBICId, .XgaKjd[aria-selected="true"]',
  /** The tab that the table is in, such as "Riders". */
  cardTableTab: '.tsp-view [role="tab"][aria-selected="true"]',
};

const MAX_TEXT = 80;
const MAX_COLUMNS = 14;
const MAX_ROWS = 20;
/** With rows that are only there for screen readers or say nothing. */
const MAX_ROWS_READ = 60;
const FORMS: Record<string, SportsForm> = { w: "win", t: "draw", l: "loss" };
/** The color of the pictures above the columns that count cards. */
const YELLOW_CARD = 'rect[fill="#FFEB3B" i]';
const RED_CARD = 'rect[fill="#E51C23" i]';

type Selectors = typeof TABLE_SELECTORS;

export type FindBadge = (holder: Element) => { badge?: number };

export function shortText(text: string | undefined, max = MAX_TEXT) {
  return text ? clampText(text, max) : undefined;
}

function readCells(row: Element, { cardTableCell }: Selectors) {
  return queryAll(row, cardTableCell).filter(
    ({ attribs }) => attribs["aria-hidden"] !== "true",
  );
}

function readColumn(
  cell: Element,
  { cardTableMain, cardTableSpoken }: Selectors,
): SportsTable["columns"][number] {
  const isMain = matches(cell, cardTableMain) || undefined;

  for (const card of ["yellow", "red"] as const) {
    if (queryOne(cell, card === "red" ? RED_CARD : YELLOW_CARD)) {
      // "RedRed cards"
      const name = elementAttr(queryOne(cell, "[aria-label]"), "aria-label");
      return { label: "", name: name?.replace(/^(.+?)(?=\1)/iu, ""), card };
    }
  }

  const label = shortText(textWithout(cell, cardTableSpoken)) ?? "";
  const name = shortText(
    elementText(queryOne(cell, cardTableSpoken)) ??
      elementAttr(cell, "aria-label") ??
      elementAttr(queryOne(cell, "[aria-label]"), "aria-label"),
  );

  return {
    label: label || (name ?? ""),
    ...(name && label && name !== label ? { name } : {}),
    ...(isMain ? { isMain } : {}),
  };
}

function readForm(cell: Element, selector: string) {
  return queryAll(cell, selector).map(
    ({ attribs }) =>
      FORMS[attribs["aria-labelledby"]?.split("-").at(-1) ?? ""] ?? "none",
  );
}

/** A heading that stands in front of the element or of one around it. */
function readHeading(element: Element, selector: string) {
  let node: Element | null = element;

  for (let level = 0; node && level < 12; level += 1) {
    const parent: Element | null =
      node.parent && isElement(node.parent) ? node.parent : null;
    const heading = parent && queryOne(parent, selector);
    if (heading) return elementText(heading);
    node = parent;
  }

  return undefined;
}

function readTitle(document: Document, table: Element, selectors: Selectors) {
  const labelledBy = table.attribs["aria-labelledby"];

  return shortText(
    elementText(queryOne(table, "caption")) ??
      elementAttr(table, "aria-label") ??
      (labelledBy && /^[\w-]+$/u.test(labelledBy)
        ? elementAttr(queryOne(document, `[id="${labelledBy}"]`), "aria-label")
        : undefined) ??
      readHeading(table, selectors.cardTableHeading) ??
      (matches(table, ".tsp-tbl")
        ? elementText(queryOne(document, selectors.cardTableTab))
        : undefined),
  );
}

export function readSportsTable(
  document: Document,
  table: Element,
  selectors: Selectors,
  findBadge: FindBadge,
): (SportsSection & { kind: "table" }) | undefined {
  const [head, ...body] = queryAll(table, selectors.cardTableRow)
    .slice(0, MAX_ROWS_READ)
    .filter(({ attribs }) => attribs["aria-hidden"] !== "true")
    .map((row) => ({ row, cells: readCells(row, selectors) }))
    .filter(({ cells }) => cells.length > 1);
  if (!head) return undefined;

  const isName = (cell: Element) => queryOne(cell, selectors.cardTableName);
  const readRow = ({ cells, row }: (typeof body)[number]) => {
    const at = Math.max(0, cells.findIndex(isName));
    const holder = cells[at];
    const name = shortText(
      elementText(holder && isName(holder)) ??
        textWithout(holder, selectors.cardTableSpoken),
    );
    if (!holder || !name) return undefined;

    const rank =
      elementText(queryOne(holder, selectors.cardTableRank)) ??
      cells
        .slice(0, at)
        .map((cell) => textWithout(cell, selectors.cardTableSpoken))
        .find(Boolean);

    return {
      ...(rank && rank.length < 5 ? { rank } : {}),
      name,
      detail: shortText(
        elementText(queryOne(holder, selectors.cardTableDetail)),
      ),
      ...findBadge(row),
      ...(matches(row, selectors.cardTableMarked)
        ? { isMarked: true as const }
        : {}),
      values: cells.slice(at + 1),
    };
  };
  const rows = body
    .map(readRow)
    .filter((row) => row !== undefined)
    .slice(0, MAX_ROWS);
  const count = rows[0]?.values.length;
  if (!count) return undefined;

  const columns = head.cells
    .slice(-count)
    .map((cell) => readColumn(cell, selectors));
  const formAt = rows[0]?.values.findIndex((cell) =>
    queryOne(cell, selectors.cardTableForm),
  );
  const shown = columns
    .map((column, index) => ({ column, index }))
    .filter(
      ({ column, index }) => index !== formAt && (column.label || column.card),
    )
    .slice(0, MAX_COLUMNS);
  if (!shown.length || columns.length !== count) return undefined;

  return {
    kind: "table",
    title: readTitle(document, table, selectors),
    label:
      shortText(
        textWithout(head.cells.at(-count - 1), selectors.cardTableSpoken),
      ) ?? "",
    columns: shown.map(({ column }) => column),
    rows: rows.flatMap(({ values, ...row }) => {
      if (values.length !== count) return [];
      const form =
        formAt === undefined || formAt < 0
          ? undefined
          : values[formAt] && readForm(values[formAt], selectors.cardTableForm);

      return {
        ...row,
        cells: shown.map(
          ({ index }) =>
            shortText(textWithout(values[index], selectors.cardTableSpoken)) ??
            "",
        ),
        ...(form?.length ? { form } : {}),
      };
    }),
  };
}
