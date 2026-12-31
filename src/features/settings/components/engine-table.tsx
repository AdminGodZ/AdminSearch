"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";

import { formatEngineName } from "@/features/search/lib/result-engines";
import {
  type EngineGroupKey,
  type EngineState,
  engineCatalog,
  engineGroupKeys,
} from "@/features/settings/lib/preferences";
import { cn } from "@/lib/utils";

const allEngines = [
  ...new Set(engineGroupKeys.flatMap((group) => engineCatalog[group])),
];

/** Every engine and every tab in one table. */
export function EngineTable({
  engines,
  highlighted,
  onToggle,
}: {
  engines: EngineState;
  /** The tab whose results the visitor came from. */
  highlighted?: EngineGroupKey;
  onToggle: (group: EngineGroupKey, engine: string, enabled: boolean) => void;
}) {
  const t = useTranslations("Settings");
  const emptyGroups = engineGroupKeys.filter(
    (group) => engines[group].size === 0,
  );

  return (
    <>
      <table className="w-full table-fixed border-collapse text-left">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="w-[32%]">
              <span className="sr-only">{t("engines.engine")}</span>
            </th>
            {engineGroupKeys.map((group) => (
              <th
                key={group}
                scope="col"
                className={cn(
                  "h-11 text-right text-[13px] font-medium",
                  group === highlighted
                    ? "text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {t(`engineGroups.${group}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {allEngines.map((engine) => {
            const name = formatEngineName(engine);

            return (
              <tr key={engine}>
                <th
                  scope="row"
                  className="truncate text-sm font-medium sm:text-[15px]"
                >
                  {name}
                </th>
                {engineGroupKeys.map((group) => (
                  <td key={group} className="h-14 p-0">
                    {engineCatalog[group].includes(engine) ? (
                      <label className="group/box flex h-full cursor-pointer items-center justify-end">
                        <span className="relative flex size-5.5 items-center justify-center">
                          <input
                            type="checkbox"
                            aria-label={`${name}, ${t(`engineGroups.${group}`)}`}
                            checked={engines[group].has(engine)}
                            onChange={(event) =>
                              onToggle(group, engine, event.target.checked)
                            }
                            className="peer absolute inset-0 cursor-pointer appearance-none rounded-md bg-foreground/20 transition-[background-color,scale] duration-150 group-hover/box:bg-foreground/30 checked:bg-primary group-hover/box:checked:bg-primary/85 group-active/box:scale-90 key-focus:bg-mid/45 key-focus:checked:bg-mid"
                          />
                          <Check
                            aria-hidden="true"
                            className="pointer-events-none relative size-3.5 scale-50 text-primary-foreground opacity-0 transition duration-150 ease-out peer-checked:scale-100 peer-checked:opacity-100"
                            strokeWidth={3.5}
                          />
                        </span>
                      </label>
                    ) : null}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {emptyGroups.length ? (
        <p
          role="status"
          className="mt-3 text-[13px] leading-5 text-destructive"
        >
          {t("engines.none", {
            tabs: emptyGroups
              .map((group) => t(`engineGroups.${group}`))
              .join(", "),
          })}
        </p>
      ) : null}
    </>
  );
}
