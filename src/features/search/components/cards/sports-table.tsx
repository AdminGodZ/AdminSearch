"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { SportsBadge } from "@/features/search/components/cards/sports-badge";
import type {
  SportsForm,
  SportsPicture,
  SportsTable,
} from "@/features/search/types";
import { cn } from "@/lib/utils";

/** A longer table opens on request. */
const FIRST_ROWS = 10;
/** Columns that a narrow screen shows besides the most important ones. */
const FIRST_COLUMNS = 4;

const formClassNames: Record<SportsForm, string> = {
  win: "bg-rise/14 text-rise",
  draw: "bg-accent text-muted-foreground",
  loss: "bg-fall/14 text-fall",
  none: "text-muted-foreground",
};

function Form({ form }: { form: SportsForm[] }) {
  const t = useTranslations("Search");

  return (
    <ol className="flex justify-end gap-0.5">
      {form.map((result, index) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: Results repeat.
          key={index}
          title={t(`sportsForms.${result}`)}
          className={cn(
            "grid size-[18px] place-items-center rounded-[5px] text-[10px] font-semibold",
            formClassNames[result],
          )}
        >
          <span aria-hidden="true">{t(`sportsFormLetters.${result}`)}</span>
          <span className="sr-only">{t(`sportsForms.${result}`)}</span>
        </li>
      ))}
    </ol>
  );
}

export function SportsTableView({
  pictures,
  table: { columns, label, rows },
}: {
  pictures: SportsPicture[];
  table: SportsTable;
}) {
  const t = useTranslations("Search");
  const [isOpen, setIsOpen] = useState(false);
  const main = columns.findIndex(({ isMain }) => isMain);
  const isRanked = rows.some(({ rank }) => rank);
  const hasBadges = rows.some(({ badge }) => badge !== undefined);
  const hasForm = rows.some(({ form }) => form);
  // Tables of teams leave out what is less important. Others scroll.
  const isExtra = (index: number) =>
    main >= 0 && index >= FIRST_COLUMNS && index !== main && index !== main - 1;
  /** The last column on a narrow screen. */
  const edge = columns.findLastIndex((_, index) => !isExtra(index));

  return (
    <div className="-mx-2 rounded-2xl bg-raised py-1.5">
      <div className="overflow-x-auto overscroll-x-contain rounded-2xl [scrollbar-width:none]">
        <table className="w-full border-separate border-spacing-0 text-[13px] leading-5 whitespace-nowrap tabular-nums">
          <thead className="text-xs text-muted-foreground">
            <tr className="h-8 [&>th]:font-normal">
              <th
                scope="col"
                className="sticky left-0 z-10 bg-raised pl-3.5 text-left"
              >
                {label}
              </th>
              {columns.map(({ card, label: short, name }, index) => (
                <th
                  // biome-ignore lint/suspicious/noArrayIndexKey: The columns never change.
                  key={index}
                  scope="col"
                  title={name}
                  className={cn(
                    "px-1.5 text-right last:pr-3.5",
                    isExtra(index) && "max-sm:hidden",
                    index === edge && "max-sm:pr-3.5",
                  )}
                >
                  {card ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "inline-block h-3 w-2 rounded-[2px] align-[-1px]",
                        card === "red" ? "bg-fall" : "bg-sun",
                      )}
                    />
                  ) : null}
                  {name ? (
                    <>
                      <span aria-hidden="true">{short}</span>
                      <span className="sr-only">{name}</span>
                    </>
                  ) : (
                    short
                  )}
                </th>
              ))}
              {hasForm ? (
                <th
                  scope="col"
                  className="pr-3.5 pl-3 text-right max-sm:hidden"
                >
                  {t("sportsForm")}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows
              .slice(0, isOpen ? undefined : FIRST_ROWS)
              .map(
                (
                  { badge, cells, detail, form, isMarked, name, rank },
                  index,
                ) => {
                  const fill = isMarked ? "bg-selected" : "bg-raised";

                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: The rows never change.
                    <tr key={index} className={cn("h-9", fill)}>
                      <th
                        scope="row"
                        className={cn(
                          "sticky left-0 z-10 max-w-52 pr-2 pl-3.5 text-left",
                          isMarked ? "font-medium" : "font-normal",
                          fill,
                        )}
                      >
                        <span className="flex items-center gap-2.5">
                          {isRanked ? (
                            <span className="min-w-4 shrink-0 text-right text-muted-foreground">
                              {rank}
                            </span>
                          ) : null}
                          {hasBadges ? (
                            <SportsBadge
                              badge={badge}
                              name={name}
                              pictures={pictures}
                              className={
                                detail ? "size-7 rounded-full" : undefined
                              }
                            />
                          ) : null}
                          <span className="min-w-0 py-1">
                            <span className="block truncate" title={name}>
                              {name}
                            </span>
                            {detail ? (
                              <span className="block truncate text-xs leading-4 font-normal text-muted-foreground">
                                {detail}
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </th>
                      {cells.map((cell, at) => (
                        <td
                          // biome-ignore lint/suspicious/noArrayIndexKey: The columns never change.
                          key={at}
                          className={cn(
                            "px-1.5 text-right last:pr-3.5",
                            at === main && "font-medium",
                            isExtra(at) && "max-sm:hidden",
                            at === edge && "max-sm:pr-3.5",
                          )}
                        >
                          {cell}
                        </td>
                      ))}
                      {hasForm ? (
                        <td className="pr-3.5 pl-3 max-sm:hidden">
                          <Form form={form ?? []} />
                        </td>
                      ) : null}
                    </tr>
                  );
                },
              )}
          </tbody>
        </table>
      </div>
      {rows.length > FIRST_ROWS ? (
        <Button
          variant="ghost"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
          className="mt-1 ml-1.5 h-8 px-2.5 text-[13px]"
        >
          {isOpen ? t("showLess") : t("sportsShowAll", { count: rows.length })}
        </Button>
      ) : null}
    </div>
  );
}
