"use client";

import { Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, type KeyboardEvent, useRef, useState } from "react";

import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { ToolStage } from "@/features/tools/components/tool-stage";
import {
  type ChemicalElement,
  ELEMENT_KINDS,
  ELEMENTS,
  type ElementKind,
  findElements,
  neighborOf,
} from "@/features/tools/lib/elements";
import { cn } from "@/lib/utils";

const HUES: Record<ElementKind, number> = {
  alkali: 25,
  alkalineEarth: 62,
  transition: 245,
  postTransition: 195,
  metalloid: 115,
  nonmetal: 155,
  halogen: 90,
  nobleGas: 290,
  lanthanide: 350,
  actinide: 320,
};
const TINT =
  "bg-[oklch(0.92_0.055_var(--hue))] text-[oklch(0.29_0.05_var(--hue))] dark:bg-[oklch(0.4_0.06_var(--hue))] dark:text-[oklch(0.95_0.03_var(--hue))]";
const hueOf = (kind: ElementKind) =>
  ({ "--hue": HUES[kind] }) as React.CSSProperties;

const FIRST = ELEMENTS[0] as ChemicalElement;
const ZERO_CELSIUS = 273.15;

function namesOf({ names }: ChemicalElement, locale: string) {
  return locale.startsWith("de") ? names.de : names.en;
}

/** "3d6" with the number of the electrons raised. */
function Electrons({ text }: { text: string }) {
  return text.split(" ").map((shell) => {
    const [, name = shell, count] = /^(\d[spdf])(\d+)$/u.exec(shell) ?? [];
    return (
      <Fragment key={shell}>
        {name}
        {count ? <sup className="text-[0.7em]">{count}</sup> : null}{" "}
      </Fragment>
    );
  });
}

/** What the colors stand for. One of them can be picked out. */
function Legend({
  chosen,
  onChoose,
}: {
  chosen: ElementKind | undefined;
  onChoose: (kind: ElementKind | undefined) => void;
}) {
  const t = useTranslations("Tools");

  return (
    <div className="col-start-3 col-end-13 row-start-1 row-end-4 flex flex-wrap content-center justify-center gap-x-0.5 px-1">
      {ELEMENT_KINDS.map((kind) => (
        <button
          key={kind}
          type="button"
          aria-pressed={chosen === kind}
          onClick={() => onChoose(chosen === kind ? undefined : kind)}
          style={hueOf(kind)}
          className="flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-1.5 text-xs whitespace-nowrap text-muted-foreground transition-colors hover:bg-hover hover:text-foreground aria-pressed:bg-selected aria-pressed:text-selected-foreground"
        >
          <span className="size-2.5 rounded-[3px] bg-[oklch(0.75_0.12_var(--hue))] dark:bg-[oklch(0.65_0.11_var(--hue))]" />
          {t(`elements.kinds.${kind}`)}
        </button>
      ))}
    </div>
  );
}

function Fact({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] leading-5 text-muted-foreground">{label}</dt>
      <dd className="text-[15px] leading-6 wrap-break-word tabular-nums">
        {children}
      </dd>
    </div>
  );
}

/** Everything about one element. */
function Details({
  element,
  navigation,
}: {
  element: ChemicalElement;
  navigation: SuggestionNavigation;
}) {
  const t = useTranslations("Tools");
  const locale = useLocale();
  const name = namesOf(element, locale);
  const { boils, density, group, kind, mass, melts, state } = element;

  const write = (value: number, options?: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(locale, options)
      .format(value)
      // A real minus sign, as wide as the plus.
      .replace("-", "−");
  const degrees = (kelvins: number) => {
    const celsius = kelvins - ZERO_CELSIUS;
    // Whole degrees, unless it is near absolute zero or room temperature.
    const digits = Math.abs(celsius) < 100 || kelvins < 100 ? 1 : 0;
    const texts = [`${write(celsius, { maximumFractionDigits: digits })} °C`];
    if (locale.startsWith("en")) {
      const fahrenheit = celsius * 1.8 + 32;
      texts.push(`${write(fahrenheit, { maximumFractionDigits: digits })} °F`);
    }
    return texts.join(" · ");
  };
  const digits = mass.split(".")[1]?.length ?? 0;

  return (
    <ToolStage className="mt-2 p-4">
      <div className="flex items-center gap-3.5">
        <div
          style={hueOf(kind)}
          className={cn(
            "flex size-16 shrink-0 flex-col rounded-xl px-2 pt-1",
            TINT,
          )}
        >
          <span className="text-[13px] leading-5 tabular-nums">
            {element.number}
          </span>
          <span className="text-center text-2xl leading-7 font-semibold">
            {element.symbol}
          </span>
        </div>
        <div className="min-w-0">
          <h3 className="text-2xl leading-8 tracking-[-0.015em] wrap-break-word">
            {name}
          </h3>
          <p className="text-[13px] leading-5 text-muted-foreground">
            {[
              t(`elements.kind.${kind}`),
              group ? t("elements.group", { group }) : undefined,
              t("elements.period", { period: element.period }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </div>
      <dl className="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
        <Fact label={t("elements.mass")}>
          {digits
            ? `${write(Number(mass), { minimumFractionDigits: digits })} u`
            : t("elements.isotope", { mass })}
        </Fact>
        {state ? (
          <Fact label={t("elements.state")}>
            {t(`elements.states.${state}`)}
          </Fact>
        ) : null}
        {density ? (
          <Fact label={t("elements.density")}>
            {state === "gas"
              ? `${write(density * 1000, { maximumSignificantDigits: 4 })} g/L`
              : `${write(density, { maximumSignificantDigits: 4 })} g/cm³`}
          </Fact>
        ) : null}
        {melts ? (
          <Fact label={t("elements.melts")}>{degrees(melts)}</Fact>
        ) : null}
        {boils ? (
          <Fact
            label={t(element.sublimes ? "elements.sublimes" : "elements.boils")}
          >
            {degrees(boils)}
          </Fact>
        ) : null}
        {element.electronegativity ? (
          <Fact label={t("elements.electronegativity")}>
            {write(element.electronegativity)}
          </Fact>
        ) : null}
        <Fact
          label={t(
            element.arePredicted
              ? "elements.electronsPredicted"
              : "elements.electrons",
          )}
        >
          <Electrons text={element.electrons} />
        </Fact>
        {element.oxidationStates.length ? (
          <Fact label={t("elements.oxidation")}>
            {element.oxidationStates
              .map((value) => write(value, { signDisplay: "exceptZero" }))
              .join(", ")}
          </Fact>
        ) : null}
        <Fact label={t("elements.discovered")}>
          {element.discovered ?? t("elements.ancient")}
        </Fact>
      </dl>
      <QueryLink
        {...navigation}
        query={t("elements.query", { name })}
        className="mt-3 -ml-2 inline-flex h-8 items-center rounded-full px-2 text-[13px] font-medium text-link transition-colors hover:bg-hover"
      >
        {t("elements.more", { name })}
      </QueryLink>
    </ToolStage>
  );
}

/** The periodic table, with what is known about each element. */
export default function ElementsTool({
  navigation,
}: {
  navigation: SuggestionNavigation;
}) {
  const t = useTranslations("Tools");
  const locale = useLocale();
  const [selected, setSelected] = useState(FIRST);
  const [kind, setKind] = useState<ElementKind>();
  const [search, setSearch] = useState("");
  const table = useRef<HTMLDivElement>(null);
  const found = search.trim() ? findElements(search) : undefined;

  const choose = (element: ChemicalElement, isFocused: boolean) => {
    setSelected(element);
    const cell = table.current?.querySelector<HTMLElement>(
      `[data-element="${element.number}"]`,
    );
    if (isFocused) cell?.focus();
    else cell?.scrollIntoView({ block: "nearest", inline: "center" });
  };
  const handleKey = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!/^Arrow/u.test(event.key)) return;
    event.preventDefault();
    const next = neighborOf(selected, event.key);
    if (next) choose(next, true);
  };

  return (
    <>
      <ToolStage className="p-2">
        <label className="flex h-9 items-center gap-2 rounded-full bg-field px-3 text-muted-foreground transition-colors focus-within:bg-field-hover hover:bg-field-hover sm:max-w-64">
          <Search className="size-4 shrink-0" strokeWidth={1.75} />
          <input
            type="text"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              const [best] = findElements(event.target.value);
              if (best) choose(best, false);
            }}
            placeholder={t("elements.find")}
            aria-label={t("elements.find")}
            autoComplete="off"
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground max-sm:text-base"
          />
        </label>
        <div className="-mx-2 mt-2 overflow-x-auto px-2 pb-1">
          {/* biome-ignore lint/a11y/noStaticElementInteractions: The keys come from the buttons in it. */}
          <div
            ref={table}
            onKeyDown={handleKey}
            className="grid min-w-[41rem] grid-cols-[repeat(18,minmax(0,1fr))] gap-0.5"
          >
            <Legend chosen={kind} onChoose={setKind} />
            {ELEMENTS.map((element) => (
              <button
                key={element.number}
                type="button"
                data-element={element.number}
                tabIndex={element === selected ? 0 : -1}
                aria-pressed={element === selected}
                aria-label={`${namesOf(element, locale)}, ${element.number}`}
                title={namesOf(element, locale)}
                onClick={() => setSelected(element)}
                style={{
                  ...hueOf(element.kind),
                  gridColumn: element.column,
                  gridRow: element.row,
                }}
                className={cn(
                  "flex h-10 cursor-pointer flex-col items-center rounded-md transition-[background-color,color,opacity] duration-100 hover:brightness-95 aria-pressed:bg-primary aria-pressed:text-primary-foreground dark:hover:brightness-115 dark:aria-pressed:bg-primary dark:aria-pressed:text-primary-foreground",
                  TINT,
                  ((kind && kind !== element.kind) ||
                    (found && !found.includes(element))) &&
                    "opacity-25",
                )}
              >
                <span className="mt-0.5 text-[10px] leading-3 tabular-nums opacity-75">
                  {element.number}
                </span>
                <span className="text-[15px] leading-5 font-medium">
                  {element.symbol}
                </span>
              </button>
            ))}
            {/* Where the two rows below belong, and the gap above them. */}
            {[6, 7].map((row) => (
              <span
                key={row}
                aria-hidden="true"
                className="col-start-3 grid place-items-center text-[10px] leading-3 text-muted-foreground"
                style={{ gridRow: row }}
              >
                {row === 6 ? "57–71" : "89–103"}
              </span>
            ))}
            <span aria-hidden="true" className="row-start-8 h-1.5" />
          </div>
        </div>
      </ToolStage>
      <Details element={selected} navigation={navigation} />
    </>
  );
}
