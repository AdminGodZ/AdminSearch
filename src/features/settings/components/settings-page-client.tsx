"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Segmented } from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatEngineName } from "@/features/search/lib/result-engines";
import {
  autocompleteProviders,
  type EngineGroupKey,
  type EngineState,
  engineCatalog,
  engineGroupKeys,
  faviconResolvers,
  MAX_PLACE_LENGTH,
  normalizePlace,
  type PersistedPreferences,
  type SettingsState,
  searchLanguageOptions,
  unitSystems,
} from "@/features/settings/lib/preferences";
import {
  updateStoredEngine,
  updateStoredSettings,
  useSyncedPreferences,
} from "@/features/settings/lib/preferences-client";
import { appearanceModes } from "@/features/settings/lib/themes";
import { locales } from "@/i18n/config";
import { cn } from "@/lib/utils";

const sectionIds = [
  "general",
  "interface",
  "privacy",
  "engines",
  "special",
] as const;
type SectionId = (typeof sectionIds)[number];

type KeysOf<Value> = {
  [K in keyof SettingsState]: SettingsState[K] extends Value ? K : never;
}[keyof SettingsState];

type SectionProps = {
  settings: SettingsState;
  save: (changes: Partial<SettingsState>) => void;
};

type Option = { label: string; value: string };

function SettingRow({
  children,
  description,
  label,
  stacked = false,
}: {
  children: ReactNode;
  description: string;
  label: string;
  /** Wide controls go below the text on phones. */
  stacked?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex justify-between gap-x-8 gap-y-3 rounded-md bg-muted px-5 py-4 first:rounded-t-3xl last:rounded-b-3xl",
        stacked ? "flex-col sm:flex-row sm:items-center" : "items-center",
      )}
    >
      <div className="min-w-0">
        <p className="text-[15px] leading-6 font-medium">{label}</p>
        <p className="max-w-[400px] text-pretty text-[13px] leading-5 text-muted-foreground">
          {description}
        </p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function ChoiceRow({
  messageKey,
  options,
  save,
  setting,
  settings,
}: SectionProps & {
  messageKey: string;
  options: Option[];
  setting: Exclude<KeysOf<string>, "place">;
}) {
  const t = useTranslations("Settings");
  const label = t(`${messageKey}Label`);
  const value = settings[setting];
  const onValueChange = (next: string) => save({ [setting]: next });
  // Up to three choices fit next to each other and take one tap.
  const isShort = options.length <= 3;

  return (
    <SettingRow
      stacked={isShort}
      label={label}
      description={t(`${messageKey}Description`)}
    >
      {isShort ? (
        <Segmented
          label={label}
          options={options}
          value={value}
          onValueChange={onValueChange}
        />
      ) : (
        <Select value={value} onValueChange={onValueChange}>
          <SelectTrigger aria-label={label} className="min-w-32 sm:min-w-40" />
          <SelectContent align="end">
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </SettingRow>
  );
}

function PlaceRow({ save, settings }: SectionProps) {
  const t = useTranslations("Common");
  const [draft, setDraft] = useState(settings.place);
  const label = t("place.label");

  return (
    <SettingRow stacked label={label} description={t("place.description")}>
      <input
        type="text"
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        maxLength={MAX_PLACE_LENGTH}
        placeholder={t("place.example")}
        // What is typed may end in a space that is not stored.
        value={
          normalizePlace(draft) === settings.place ? draft : settings.place
        }
        onChange={(event) => {
          setDraft(event.target.value);
          save({ place: event.target.value });
        }}
        className="h-10 w-full rounded-full bg-raised px-4 text-base font-medium outline-hidden sm:text-sm transition-colors placeholder:font-normal placeholder:text-muted-foreground hover:bg-accent focus:bg-focus sm:w-48"
      />
    </SettingRow>
  );
}

function SwitchRow({
  messageKey,
  save,
  setting,
  settings,
}: SectionProps & { messageKey: string; setting: KeysOf<boolean> }) {
  const t = useTranslations("Settings");
  const label = t(`${messageKey}Label`);

  return (
    <SettingRow label={label} description={t(`${messageKey}Description`)}>
      <Switch
        aria-label={label}
        checked={settings[setting]}
        onCheckedChange={(checked) => save({ [setting]: checked })}
      />
    </SettingRow>
  );
}

function GeneralSection(props: SectionProps) {
  const t = useTranslations("Settings");
  const common = useTranslations("Common");
  const fromCommon = (group: string, values: readonly string[]) =>
    values.map((value) => ({ value, label: common(`${group}.${value}`) }));
  const providers = (values: readonly string[]) =>
    values.map((value) => ({ value, label: formatEngineName(value) }));

  return (
    <>
      <ChoiceRow
        {...props}
        messageKey="general.searchLocale"
        setting="locale"
        options={searchLanguageOptions.map((value) => ({
          value,
          label: common(`languages.${value.replace("-", "")}`),
        }))}
      />
      <PlaceRow {...props} />
      <ChoiceRow
        {...props}
        messageKey="general.defaultTab"
        setting="defaultTab"
        options={fromCommon("tabs", ["all", "images", "videos", "news"])}
      />
      <ChoiceRow
        {...props}
        messageKey="general.safeSearch"
        setting="safeSearch"
        options={[
          { value: "0", label: common("safeSearch.off") },
          { value: "1", label: common("safeSearch.moderate") },
          { value: "2", label: common("safeSearch.strict") },
        ]}
      />
      <ChoiceRow
        {...props}
        messageKey="general.timeRange"
        setting="timeRange"
        options={fromCommon("timeRanges", ["any", "day", "month", "year"])}
      />
      <ChoiceRow
        {...props}
        messageKey="general.autocomplete"
        setting="autocomplete"
        options={[
          { value: "off", label: t("general.autocompleteOff") },
          ...providers(autocompleteProviders),
        ]}
      />
      <SwitchRow {...props} messageKey="general.aiAnswer" setting="aiAnswer" />
      <ChoiceRow
        {...props}
        messageKey="general.faviconResolver"
        setting="faviconResolver"
        options={providers(faviconResolvers)}
      />
      <ChoiceRow
        {...props}
        messageKey="general.loadMore"
        setting="loadMoreCount"
        options={["10", "20", "30", "40"].map((value) => ({
          value,
          label: t("general.resultCount", { count: Number(value) }),
        }))}
      />
      <ChoiceRow
        {...props}
        messageKey="general.resultReuse"
        setting="resultReuseMode"
        options={[
          { value: "fresh", label: t("general.fetchFresh") },
          { value: "cache", label: t("general.cacheVisited") },
        ]}
      />
    </>
  );
}

function InterfaceSection(props: SectionProps) {
  const common = useTranslations("Common");

  return (
    <>
      <ChoiceRow
        {...props}
        messageKey="interface.appearance"
        setting="theme"
        options={appearanceModes.map((value) => ({
          value,
          label: common(`themes.${value}`),
        }))}
      />
      <ChoiceRow
        {...props}
        messageKey="interface.uiLanguage"
        setting="uiLanguage"
        options={locales.map((value) => ({
          value,
          label: common(`languages.${value}`),
        }))}
      />
      <ChoiceRow
        {...props}
        messageKey="interface.units"
        setting="units"
        options={unitSystems.map((value) => ({
          value,
          label: common(`units.${value}`),
        }))}
      />
      <ChoiceRow
        {...props}
        messageKey="interface.urlFormatting"
        setting="urlFormatting"
        options={["pretty", "full", "host"].map((value) => ({
          value,
          label: common(`urlFormats.${value}`),
        }))}
      />
      <SwitchRow
        {...props}
        messageKey="interface.openNewTab"
        setting="openInNewTab"
      />
      <SwitchRow
        {...props}
        messageKey="interface.infiniteScroll"
        setting="infiniteScroll"
      />
      <SwitchRow
        {...props}
        messageKey="interface.showFavicons"
        setting="showFavicons"
      />
      <SwitchRow
        {...props}
        messageKey="interface.showThumbnails"
        setting="showThumbnails"
      />
      <SwitchRow
        {...props}
        messageKey="interface.compactDensity"
        setting="compactDensity"
      />
      <SwitchRow
        {...props}
        messageKey="interface.queryTitle"
        setting="queryInTitle"
      />
    </>
  );
}

function PrivacySection(props: SectionProps) {
  return (
    <>
      <SwitchRow
        {...props}
        messageKey="privacy.trackerCleaner"
        setting="trackerCleaner"
      />
      <SwitchRow
        {...props}
        messageKey="privacy.storeDefaults"
        setting="storeDefaultsLocally"
      />
    </>
  );
}

function SpecialSection(props: SectionProps) {
  const t = useTranslations("Settings");

  return (
    <>
      <SwitchRow {...props} messageKey="special.tools" setting="tools" />
      <SwitchRow
        {...props}
        messageKey="special.calculator"
        setting="calculator"
      />
      <SwitchRow
        {...props}
        messageKey="special.unitConverter"
        setting="unitConverter"
      />
      <SwitchRow {...props} messageKey="special.timeZone" setting="timeZone" />
      <SwitchRow
        {...props}
        messageKey="special.hashLookup"
        setting="hashSearch"
      />
      <SwitchRow {...props} messageKey="special.selfInfo" setting="selfInfo" />
      <SwitchRow {...props} messageKey="special.torCheck" setting="torCheck" />
      {["statistics", "random"].map((command) => (
        <SettingRow
          key={command}
          label={t(`special.${command}Label`)}
          description={t(`special.${command}Description`)}
        >
          <span className="text-[13px] text-muted-foreground">
            {t("special.alwaysAvailable")}
          </span>
        </SettingRow>
      ))}
    </>
  );
}

/** Every engine and every tab in one table. */
function EnginesSection({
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
  const allEngines = [
    ...new Set(engineGroupKeys.flatMap((group) => engineCatalog[group])),
  ];
  const emptyGroups = engineGroupKeys.filter(
    (group) => engines[group].size === 0,
  );

  return (
    <div className="pt-1 md:-mx-5">
      <table className="w-full table-fixed border-separate border-spacing-x-0 border-spacing-y-0.5 text-left">
        <thead>
          <tr>
            <th scope="col" className="w-[34%]">
              <span className="sr-only">{t("engines.engine")}</span>
            </th>
            {engineGroupKeys.map((group) => (
              <th
                key={group}
                scope="col"
                className={cn(
                  "h-11 text-center text-[13px] font-medium",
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
        <tbody>
          {allEngines.map((engine) => {
            const name = formatEngineName(engine);

            return (
              <tr key={engine} className="group/row">
                <th
                  scope="row"
                  className="truncate rounded-l-md bg-muted pl-4 text-sm font-medium group-first/row:rounded-tl-3xl group-last/row:rounded-bl-3xl sm:pl-5 sm:text-[15px]"
                >
                  {name}
                </th>
                {engineGroupKeys.map((group) => (
                  <td
                    key={group}
                    className="h-15 bg-muted p-0 text-center last:rounded-r-md last:pr-1 group-first/row:last:rounded-tr-3xl group-last/row:last:rounded-br-3xl"
                  >
                    {engineCatalog[group].includes(engine) ? (
                      <label className="relative inline-flex size-11 cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          aria-label={`${name}, ${t(`engineGroups.${group}`)}`}
                          checked={engines[group].has(engine)}
                          onChange={(event) =>
                            onToggle(group, engine, event.target.checked)
                          }
                          className="peer size-5.5 cursor-pointer appearance-none rounded-md bg-input transition-[background-color,scale] duration-150 checked:bg-primary hover:bg-input/75 checked:hover:bg-primary/85 active:scale-90 key-focus:bg-vivid/45 key-focus:checked:bg-vivid"
                        />
                        <Check
                          className="pointer-events-none absolute size-3.5 scale-50 text-primary-foreground opacity-0 transition duration-150 ease-out peer-checked:scale-100 peer-checked:opacity-100"
                          strokeWidth={3.5}
                        />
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
          className="mt-4 px-5 text-[13px] leading-5 text-body max-md:px-0"
        >
          {t("engines.none", {
            tabs: emptyGroups
              .map((group) => t(`engineGroups.${group}`))
              .join(", "),
          })}
        </p>
      ) : null}
    </div>
  );
}

export function SettingsPageClient({
  initialEngineGroup,
  initialPreferences,
}: {
  initialEngineGroup?: EngineGroupKey;
  initialPreferences: PersistedPreferences;
}) {
  const t = useTranslations("Settings");
  // The stored settings are the only state, so the header, other tabs and
  // this page always show the same.
  const { engines, settings } = useSyncedPreferences(initialPreferences);
  const [saveFailed, setSaveFailed] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionId>(
    initialEngineGroup ? "engines" : "general",
  );
  const props: SectionProps = {
    settings,
    save: (changes) => setSaveFailed(!updateStoredSettings(changes)),
  };
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    // On phones the sections are one row that is wider than the screen.
    const nav = navRef.current;
    const button = nav?.querySelector(`[data-section="${activeSection}"]`);

    if (nav && button) {
      const { left, width } = button.getBoundingClientRect();
      const start = nav.getBoundingClientRect().left;
      nav.scrollBy({ left: left - start - (nav.clientWidth - width) / 2 });
    }
  }, [activeSection]);

  const hasDescription =
    activeSection === "engines" || activeSection === "special";

  return (
    <div className="grid flex-1 grid-cols-1 content-start px-4 pt-6 pb-16 md:grid-cols-[180px_minmax(0,652px)] md:px-6 md:pt-8">
      <div className="md:col-start-2">
        <h1 className="text-[32px] leading-10 font-semibold tracking-[-0.03em]">
          {t("title")}
        </h1>
        <p className="mt-1 text-[15px] leading-6 text-muted-foreground">
          {t("subtitle")}
        </p>
        {saveFailed ? (
          <p role="alert" className="mt-3 text-sm leading-6 text-destructive">
            {t("saveFailed")}
          </p>
        ) : null}
      </div>

      <nav
        ref={navRef}
        aria-label={t("sectionsAria")}
        className="-mx-4 mt-6 flex gap-1 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:sticky md:top-6 md:mx-0 md:mr-10 md:-ml-3 md:flex-col md:self-start md:overflow-visible md:p-0"
      >
        {sectionIds.map((section) => (
          <button
            key={section}
            type="button"
            data-section={section}
            aria-current={section === activeSection ? "true" : undefined}
            onClick={() => setActiveSection(section)}
            className={cn(
              "h-9 shrink-0 cursor-pointer rounded-full px-3 text-left text-sm font-medium transition-colors",
              section === activeSection
                ? "bg-selected text-selected-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`nav.${section}`)}
          </button>
        ))}
      </nav>

      <section
        key={activeSection}
        aria-label={t(`nav.${activeSection}`)}
        className="appear mt-3 min-w-0 md:col-start-2 md:mt-4"
      >
        {hasDescription ? (
          <p className="pt-3 text-sm leading-6 text-body">
            {t(`${activeSection}.description`)}
          </p>
        ) : null}
        {activeSection === "engines" ? (
          <EnginesSection
            engines={engines}
            highlighted={initialEngineGroup}
            onToggle={(group, engine, enabled) =>
              setSaveFailed(!updateStoredEngine(group, engine, enabled))
            }
          />
        ) : (
          <div className="mt-3 space-y-0.5 md:-mx-5">
            {activeSection === "general" ? (
              <GeneralSection {...props} />
            ) : activeSection === "interface" ? (
              <InterfaceSection {...props} />
            ) : activeSection === "privacy" ? (
              <PrivacySection {...props} />
            ) : (
              <SpecialSection {...props} />
            )}
          </div>
        )}
      </section>
    </div>
  );
}
