"use client";

import {
  Globe,
  Image as ImageIcon,
  Info,
  Monitor,
  Newspaper,
  Palette,
  Search,
  ShieldCheck,
  Sparkles,
  Video,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Tabs } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatEngineName } from "@/features/search/lib/result-engines";
import {
  autocompleteProviders,
  type EngineGroupKey,
  type EngineState,
  engineCatalog,
  engineGroupKeys,
  faviconResolvers,
  type PersistedPreferences,
  rebasePreferences,
  type SettingsState,
  samePreferences,
  searchLanguageOptions,
} from "@/features/settings/lib/preferences";
import {
  readPersistedPreferencesFromBrowser,
  storePreferences,
  subscribeToPreferences,
} from "@/features/settings/lib/preferences-client";
import { appearanceModes, colorThemes } from "@/features/settings/lib/themes";
import { locales } from "@/i18n/config";
import { cn } from "@/lib/utils";

type SectionId = "general" | "interface" | "privacy" | "engines" | "special";

const navSectionDefinitions: Array<{
  id: SectionId;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "general",
    icon: Globe,
  },
  {
    id: "interface",
    icon: Palette,
  },
  {
    id: "privacy",
    icon: ShieldCheck,
  },
  {
    id: "engines",
    icon: Monitor,
  },
  {
    id: "special",
    icon: Sparkles,
  },
];

const engineGroupIcons: Record<
  EngineGroupKey,
  React.ComponentType<{ className?: string }>
> = {
  general: Search,
  images: ImageIcon,
  videos: Video,
  news: Newspaper,
};

const selectTriggerClass =
  "h-10 w-full min-w-[200px] rounded-xl border-[var(--surface-panel-border)] bg-background px-3.5 text-[14px] font-medium shadow-none hover:border-foreground/20 focus-visible:border-foreground/30 focus-visible:ring-foreground/5 data-[state=open]:border-foreground/30";
const settingsToastWidth = "min(calc(100vw - 2rem), 660px)";
const providerLabels: Record<string, string> = {
  bing: "Bing",
  brave: "Brave",
  duckduckgo: "DuckDuckGo",
  google: "Google",
  kagi: "Kagi",
  qwant: "Qwant",
  startpage: "Startpage",
  wikipedia: "Wikipedia",
  yandex: "Yandex",
};

type SettingRowProps = {
  label: string;
  description: string;
  children: React.ReactNode;
};

function SettingRow({ label, description, children }: SettingRowProps) {
  return (
    <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div className="min-w-0 sm:max-w-[520px]">
        <p className="text-[14.5px] font-medium text-[var(--text-strong)]">
          {label}
        </p>
        <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-soft)]">
          {description}
        </p>
      </div>
      <div className="flex shrink-0 items-center sm:justify-end">
        {children}
      </div>
    </div>
  );
}

function Toggle({
  checked,
  onToggle,
  label,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        checked
          ? "bg-foreground"
          : "bg-[var(--surface-chip-border)] hover:bg-[var(--surface-chip-border)]/80",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 size-5 rounded-full bg-background shadow-sm transition-transform",
          checked ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );
}

type StringSettingKey = {
  [K in keyof SettingsState]: SettingsState[K] extends string ? K : never;
}[keyof SettingsState];

function SelectSettingRow({
  messageKey,
  setting,
  settings,
  updateSetting,
  options,
}: {
  messageKey: string;
  setting: StringSettingKey;
  settings: SettingsState;
  updateSetting: UpdateSetting;
  options: Array<{ label: string; value: string }>;
}) {
  const t = useTranslations("Settings");
  const label = t(`${messageKey}Label`);

  return (
    <SettingRow label={label} description={t(`${messageKey}Description`)}>
      <Select
        value={settings[setting]}
        onValueChange={(value) => updateSetting(setting, value)}
      >
        <SelectTrigger className={selectTriggerClass} aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent
          position="popper"
          align="center"
          className="min-w-[220px] p-1"
        >
          <SelectGroup className="p-0">
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </SettingRow>
  );
}

type BooleanSettingKey = {
  [K in keyof SettingsState]: SettingsState[K] extends boolean ? K : never;
}[keyof SettingsState];

function ToggleSettingRow({
  messageKey,
  setting,
  settings,
  updateSetting,
}: {
  messageKey: string;
  setting: BooleanSettingKey;
  settings: SettingsState;
  updateSetting: UpdateSetting;
}) {
  const t = useTranslations("Settings");
  const label = t(`${messageKey}Label`);

  return (
    <SettingRow label={label} description={t(`${messageKey}Description`)}>
      <Toggle
        checked={settings[setting]}
        onToggle={() => updateSetting(setting, !settings[setting])}
        label={label}
      />
    </SettingRow>
  );
}

type EngineRowsProps = {
  groupKey: EngineGroupKey;
  filter: string;
  selected: Set<string>;
  onToggle: (engine: string) => void;
};

function EngineRows({ groupKey, filter, selected, onToggle }: EngineRowsProps) {
  const t = useTranslations("Settings");
  const normalizedFilter = filter.trim().toLowerCase();
  const engines = normalizedFilter
    ? engineCatalog[groupKey].filter((engine) =>
        engine.toLowerCase().includes(normalizedFilter),
      )
    : engineCatalog[groupKey];

  if (engines.length === 0) {
    return (
      <p className="py-5 text-[13px] text-[var(--text-soft)]">
        {t("noEngines")}
      </p>
    );
  }

  return (
    <div className="divide-y divide-[var(--surface-panel-border)]">
      {engines.map((engine) => {
        const label = formatEngineName(engine);

        return (
          <div
            key={engine}
            className="flex min-h-14 items-center justify-between gap-4 py-3"
          >
            <p className="min-w-0 truncate text-[14.5px] font-medium text-[var(--text-strong)]">
              {label}
            </p>
            <Toggle
              checked={selected.has(engine)}
              onToggle={() => onToggle(engine)}
              label={label}
            />
          </div>
        );
      })}
    </div>
  );
}

function SectionHeader({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="mb-2">
      <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-strong)]">
        {title}
      </h2>
      <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--text-soft)]">
        {description}
      </p>
    </div>
  );
}

type UpdateSetting = <K extends keyof SettingsState>(
  key: K,
  value: SettingsState[K],
) => void;

type SettingsSectionProps = {
  settings: SettingsState;
  updateSetting: UpdateSetting;
};

function SettingsSidebar({
  activeSection,
  onSelect,
}: {
  activeSection: SectionId;
  onSelect: (section: SectionId) => void;
}) {
  const t = useTranslations("Settings");

  return (
    <aside className="lg:sticky lg:top-8 lg:h-fit lg:border-r lg:border-[var(--surface-panel-border)] lg:pr-8 xl:pr-12">
      <div className="mb-8 px-2.5">
        <h1 className="text-[22px] font-semibold tracking-tight text-[var(--text-strong)]">
          {t("title")}
        </h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-soft)]">
          {t("subtitle")}
        </p>
      </div>

      <p className="mb-3 px-2.5 text-[11px] font-semibold text-[var(--text-soft)]">
        {t("sections")}
      </p>

      <nav className="flex flex-col gap-0.5" aria-label={t("sectionsAria")}>
        {navSectionDefinitions.map((section) => {
          const Icon = section.icon;
          const isActive = section.id === activeSection;

          return (
            <button
              key={section.id}
              type="button"
              aria-current={isActive ? "true" : undefined}
              onClick={() => onSelect(section.id)}
              className={cn(
                "group/nav relative flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[14px] font-medium transition-colors",
                isActive
                  ? "bg-foreground/[0.06] text-[var(--text-strong)]"
                  : "text-[var(--text-body)] hover:bg-foreground/[0.03] hover:text-[var(--text-strong)]",
              )}
            >
              {isActive ? (
                <span
                  className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-foreground"
                  aria-hidden
                />
              ) : null}
              <Icon
                className={cn(
                  "size-4 transition-colors",
                  isActive
                    ? "text-[var(--text-strong)]"
                    : "text-[var(--text-soft)] group-hover/nav:text-[var(--text-strong)]",
                )}
              />
              <span className="flex-1">{t(`nav.${section.id}.label`)}</span>
            </button>
          );
        })}
      </nav>

      <div className="mt-8 hidden pr-2 lg:block">
        <div className="flex items-center gap-2 px-2.5 text-[12px] font-semibold text-[var(--text-soft)]">
          <Info className="size-3.5" />
          {t("cookieDefaultsTitle")}
        </div>
        <p className="mt-1.5 px-2.5 text-[12px] leading-relaxed text-[var(--text-soft)]">
          {t("cookieDefaultsDescription")}
        </p>
      </div>
    </aside>
  );
}

function GeneralSettingsSection(props: SettingsSectionProps) {
  const t = useTranslations("Settings");
  const common = useTranslations("Common");

  return (
    <div className="space-y-8">
      <SectionHeader
        title={t("nav.general.label")}
        description={t("nav.general.description")}
      />

      <div className="divide-y divide-[var(--surface-panel-border)]">
        <SelectSettingRow
          {...props}
          messageKey="general.searchLocale"
          setting="locale"
          options={searchLanguageOptions.map((value) => ({
            value,
            label: common(`languages.${value.replace("-", "")}`),
          }))}
        />
        <SelectSettingRow
          {...props}
          messageKey="general.defaultTab"
          setting="defaultTab"
          options={[
            { value: "all", label: common("tabs.all") },
            { value: "images", label: common("tabs.images") },
            { value: "videos", label: common("tabs.videos") },
            { value: "news", label: common("tabs.news") },
          ]}
        />
        <SelectSettingRow
          {...props}
          messageKey="general.safeSearch"
          setting="safeSearch"
          options={[
            { value: "0", label: common("safeSearch.off") },
            { value: "1", label: common("safeSearch.moderate") },
            { value: "2", label: common("safeSearch.strict") },
          ]}
        />
        <SelectSettingRow
          {...props}
          messageKey="general.timeRange"
          setting="timeRange"
          options={[
            { value: "any", label: common("timeRanges.any") },
            { value: "day", label: common("timeRanges.day") },
            { value: "month", label: common("timeRanges.month") },
            { value: "year", label: common("timeRanges.year") },
          ]}
        />
        <SelectSettingRow
          {...props}
          messageKey="general.autocomplete"
          setting="autocomplete"
          options={[
            { value: "off", label: t("general.autocompleteOff") },
            ...autocompleteProviders.map((value) => ({
              value,
              label: providerLabels[value],
            })),
          ]}
        />
        <SelectSettingRow
          {...props}
          messageKey="general.faviconResolver"
          setting="faviconResolver"
          options={faviconResolvers.map((value) => ({
            value,
            label: providerLabels[value],
          }))}
        />
        <SelectSettingRow
          {...props}
          messageKey="general.loadMore"
          setting="loadMoreCount"
          options={[10, 20, 30, 40].map((count) => ({
            value: String(count),
            label: t("general.resultCount", { count }),
          }))}
        />
        <SelectSettingRow
          {...props}
          messageKey="general.resultReuse"
          setting="resultReuseMode"
          options={[
            { value: "fresh", label: t("general.fetchFresh") },
            { value: "cache", label: t("general.cacheVisited") },
          ]}
        />
      </div>
    </div>
  );
}

function InterfaceSettingsSection(props: SettingsSectionProps) {
  const t = useTranslations("Settings");
  const common = useTranslations("Common");

  return (
    <div className="space-y-8">
      <SectionHeader
        title={t("nav.interface.label")}
        description={t("nav.interface.description")}
      />
      <div className="divide-y divide-[var(--surface-panel-border)]">
        <SelectSettingRow
          {...props}
          messageKey="interface.uiLanguage"
          setting="uiLanguage"
          options={locales.map((value) => ({
            value,
            label: common(`languages.${value}`),
          }))}
        />
        <SelectSettingRow
          {...props}
          messageKey="interface.appearance"
          setting="theme"
          options={appearanceModes.map((value) => ({
            value,
            label: common(`themes.${value}`),
          }))}
        />
        <SelectSettingRow
          {...props}
          messageKey="interface.theme"
          setting="colorTheme"
          options={colorThemes.map(({ label, value }) => ({ label, value }))}
        />
        <ToggleSettingRow
          {...props}
          messageKey="interface.openNewTab"
          setting="openInNewTab"
        />
        <SelectSettingRow
          {...props}
          messageKey="interface.urlFormatting"
          setting="urlFormatting"
          options={[
            { value: "pretty", label: common("urlFormats.pretty") },
            { value: "full", label: common("urlFormats.full") },
            { value: "host", label: common("urlFormats.host") },
          ]}
        />
        <ToggleSettingRow
          {...props}
          messageKey="interface.infiniteScroll"
          setting="infiniteScroll"
        />
        <ToggleSettingRow
          {...props}
          messageKey="interface.showFavicons"
          setting="showFavicons"
        />
        <ToggleSettingRow
          {...props}
          messageKey="interface.showThumbnails"
          setting="showThumbnails"
        />
        <ToggleSettingRow
          {...props}
          messageKey="interface.compactDensity"
          setting="compactDensity"
        />
        <ToggleSettingRow
          {...props}
          messageKey="interface.queryTitle"
          setting="queryInTitle"
        />
      </div>
    </div>
  );
}

function PrivacySettingsSection(props: SettingsSectionProps) {
  const t = useTranslations("Settings");

  return (
    <div className="space-y-8">
      <SectionHeader
        title={t("nav.privacy.label")}
        description={t("nav.privacy.description")}
      />
      <div className="divide-y divide-[var(--surface-panel-border)]">
        <ToggleSettingRow
          {...props}
          messageKey="privacy.trackerCleaner"
          setting="trackerCleaner"
        />
        <ToggleSettingRow
          {...props}
          messageKey="privacy.storeDefaults"
          setting="storeDefaultsLocally"
        />
      </div>
    </div>
  );
}

function EnginesSettingsSection({
  activeEngineGroup,
  engineFilter,
  engines,
  onActiveGroupChange,
  onFilterChange,
  onToggle,
}: {
  activeEngineGroup: EngineGroupKey;
  engineFilter: string;
  engines: EngineState;
  onActiveGroupChange: (group: EngineGroupKey) => void;
  onFilterChange: (filter: string) => void;
  onToggle: (group: EngineGroupKey, engine: string) => void;
}) {
  const t = useTranslations("Settings");

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t("engines.title")}
        description={t("engines.description")}
      />

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[var(--text-soft)]" />
        <Input
          value={engineFilter}
          onChange={(event) => onFilterChange(event.target.value)}
          placeholder={t("engines.filterPlaceholder")}
          className="h-10 rounded-xl border-[var(--surface-panel-border)] bg-background pl-10 text-[14px] shadow-none hover:border-foreground/20 focus-visible:border-foreground/30 focus-visible:ring-foreground/5"
        />
      </div>

      <Tabs.Root
        value={activeEngineGroup}
        onValueChange={(group) => onActiveGroupChange(group as EngineGroupKey)}
        className="space-y-6"
      >
        <Tabs.List
          aria-label={t("engines.categoriesAria")}
          className="grid grid-cols-2 gap-x-3 border-b border-[var(--surface-panel-border)] sm:flex sm:gap-0 sm:overflow-x-auto"
        >
          {engineGroupKeys.map((key, index) => {
            const Icon = engineGroupIcons[key];

            return (
              <div key={key} className="flex shrink-0 items-center">
                {index > 0 ? (
                  <span className="mx-5 hidden h-5 w-px bg-[var(--surface-panel-border)] sm:block" />
                ) : null}
                <Tabs.Trigger
                  value={key}
                  className={cn(
                    "inline-flex h-11 min-w-0 cursor-pointer items-center gap-1.5 border-b-2 px-0 text-[13px] sm:shrink-0 sm:gap-2 sm:text-[14px] font-medium transition-colors",
                    key === activeEngineGroup
                      ? "border-foreground text-[var(--text-strong)]"
                      : "border-transparent text-[var(--text-soft)] hover:text-[var(--text-strong)]",
                  )}
                >
                  <Icon className="size-4 max-[355px]:hidden" aria-hidden />
                  <span>{t(`engineGroups.${key}`)}</span>
                  <span className="text-[12px] text-[var(--text-soft)]">
                    {engines[key].size}/{engineCatalog[key].length}
                  </span>
                </Tabs.Trigger>
              </div>
            );
          })}
        </Tabs.List>

        {engineGroupKeys.map((key) => (
          <Tabs.Content key={key} value={key}>
            <EngineRows
              groupKey={key}
              filter={engineFilter}
              selected={engines[key]}
              onToggle={(engine) => onToggle(key, engine)}
            />
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </div>
  );
}

function SpecialSettingsSection(props: SettingsSectionProps) {
  const t = useTranslations("Settings");

  return (
    <div className="space-y-8">
      <SectionHeader
        title={t("special.title")}
        description={t("special.description")}
      />
      <div className="divide-y divide-[var(--surface-panel-border)]">
        <SettingRow
          label={t("special.statisticsLabel")}
          description={t("special.statisticsDescription")}
        >
          <p className="rounded-full bg-[var(--control-bg)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-soft)]">
            {t("special.alwaysAvailable")}
          </p>
        </SettingRow>
        <SettingRow
          label={t("special.randomLabel")}
          description={t("special.randomDescription")}
        >
          <p className="rounded-full bg-[var(--control-bg)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-soft)]">
            {t("special.alwaysAvailable")}
          </p>
        </SettingRow>
        <ToggleSettingRow
          {...props}
          messageKey="special.hashLookup"
          setting="hashSearch"
        />
        <ToggleSettingRow
          {...props}
          messageKey="special.torCheck"
          setting="torCheck"
        />
        <ToggleSettingRow
          {...props}
          messageKey="special.calculator"
          setting="calculator"
        />
        <ToggleSettingRow
          {...props}
          messageKey="special.unitConverter"
          setting="unitConverter"
        />
        <ToggleSettingRow
          {...props}
          messageKey="special.selfInfo"
          setting="selfInfo"
        />
        <ToggleSettingRow
          {...props}
          messageKey="special.timeZone"
          setting="timeZone"
        />
      </div>
    </div>
  );
}

type SettingsPagePreviewProps = {
  initialEngineGroup?: EngineGroupKey;
  initialPreferences: PersistedPreferences;
};

export function SettingsPagePreview({
  initialEngineGroup,
  initialPreferences,
}: SettingsPagePreviewProps) {
  const t = useTranslations("Settings");
  const saveHandlerRef = useRef<() => void>(() => undefined);
  const discardHandlerRef = useRef<() => void>(() => undefined);
  const toastIdRef = useRef<number | string>(undefined);
  const [{ saved, edited }, setPreferences] = useState({
    saved: initialPreferences,
    edited: initialPreferences,
  });
  const [saveFailed, setSaveFailed] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionId>(
    initialEngineGroup ? "engines" : "general",
  );
  const [engineFilter, setEngineFilter] = useState("");
  const [activeEngineGroup, setActiveEngineGroup] = useState<EngineGroupKey>(
    initialEngineGroup ?? "general",
  );
  const { engines, settings } = edited;
  const isDirty = !samePreferences(saved, edited);

  useEffect(() => {
    // The header and other tabs change preferences too. Unsaved edits stay on
    // top of whatever is stored now.
    function followStoredPreferences() {
      const stored = readPersistedPreferencesFromBrowser();

      setPreferences((current) =>
        samePreferences(current.saved, stored)
          ? current
          : {
              saved: stored,
              edited: rebasePreferences(current.saved, current.edited, stored),
            },
      );
    }

    followStoredPreferences();

    return subscribeToPreferences(followStoredPreferences);
  }, []);

  const updateSetting: UpdateSetting = (key, value) => {
    setPreferences((current) => ({
      ...current,
      edited: {
        ...current.edited,
        settings: { ...current.edited.settings, [key]: value },
      },
    }));
  };

  function toggleEngine(group: EngineGroupKey, engine: string) {
    setPreferences((current) => {
      const next = new Set(current.edited.engines[group]);

      if (!next.delete(engine)) {
        next.add(engine);
      }

      return {
        ...current,
        edited: {
          ...current.edited,
          engines: { ...current.edited.engines, [group]: next },
        },
      };
    });
  }

  function discardChanges() {
    setPreferences({ saved, edited: saved });
    setSaveFailed(false);
  }

  function saveChanges() {
    // Another tab may have saved without this one hearing about it.
    const next = rebasePreferences(
      saved,
      edited,
      readPersistedPreferencesFromBrowser(),
    );
    const stored = storePreferences(next);

    setSaveFailed(!stored);

    if (stored) {
      setPreferences({ saved: next, edited: next });
    }
  }

  useEffect(() => {
    saveHandlerRef.current = saveChanges;
    discardHandlerRef.current = discardChanges;
  });

  useEffect(() => {
    if (!isDirty) {
      return;
    }

    toastIdRef.current = toast.custom(
      () => (
        <div className="flex w-full flex-col items-center gap-3 rounded-3xl border border-foreground/10 bg-[color-mix(in_oklab,var(--surface-panel)_74%,transparent)] px-5 py-3 text-foreground shadow-[0_18px_60px_rgb(0_0_0_/_0.18)] backdrop-blur-2xl sm:flex-row sm:justify-between sm:gap-4 sm:rounded-full">
          <div className="flex items-center gap-2.5">
            <span className="relative flex size-2 shrink-0">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-foreground/25 opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-foreground/70" />
            </span>
            <p className="text-[13.5px] font-medium text-[var(--text-strong)]">
              {t(saveFailed ? "saveFailed" : "unsavedChanges")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => discardHandlerRef.current()}
              className="cursor-pointer rounded-full px-4 text-[var(--text-soft)] hover:bg-foreground/[0.06] hover:text-[var(--text-strong)]"
            >
              {t("discard")}
            </Button>
            <Button
              variant="inverse"
              size="sm"
              onClick={() => saveHandlerRef.current()}
              className="cursor-pointer rounded-full px-5"
            >
              {t("saveChanges")}
            </Button>
          </div>
        </div>
      ),
      {
        id: toastIdRef.current,
        duration: Infinity,
        // It holds the only save button, so it must not be swiped away.
        dismissible: false,
        position: "bottom-center",
        style: { width: settingsToastWidth },
        unstyled: true,
      },
    );
  }, [isDirty, saveFailed, t]);

  useEffect(() => {
    if (!isDirty) {
      return;
    }

    return () => {
      toast.dismiss(toastIdRef.current);
      // The next bar needs its own id. One that reuses the id of a bar that
      // is still closing disappears with it.
      toastIdRef.current = undefined;
    };
  }, [isDirty]);

  return (
    <section className="relative mx-auto flex w-full max-w-[1360px] flex-1 flex-col px-6 pt-10 pb-32 sm:px-8 lg:px-10">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-0">
        <SettingsSidebar
          activeSection={activeSection}
          onSelect={setActiveSection}
        />

        <div className="min-w-0 lg:pl-10 xl:pl-14">
          {activeSection === "general" ? (
            <GeneralSettingsSection
              settings={settings}
              updateSetting={updateSetting}
            />
          ) : null}
          {activeSection === "interface" ? (
            <InterfaceSettingsSection
              settings={settings}
              updateSetting={updateSetting}
            />
          ) : null}
          {activeSection === "privacy" ? (
            <PrivacySettingsSection
              settings={settings}
              updateSetting={updateSetting}
            />
          ) : null}
          {activeSection === "engines" ? (
            <EnginesSettingsSection
              activeEngineGroup={activeEngineGroup}
              engineFilter={engineFilter}
              engines={engines}
              onActiveGroupChange={setActiveEngineGroup}
              onFilterChange={setEngineFilter}
              onToggle={toggleEngine}
            />
          ) : null}
          {activeSection === "special" ? (
            <SpecialSettingsSection
              settings={settings}
              updateSetting={updateSetting}
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}
