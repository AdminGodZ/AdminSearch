import type { SearchTab } from "@/features/search/types";
import {
  autocompleteProviders,
  faviconResolvers,
} from "@/features/settings/lib/provider-options";
import {
  type AppearanceMode,
  appearanceModes,
  type ColorTheme,
  colorThemes,
  DEFAULT_APPEARANCE_MODE,
  DEFAULT_COLOR_THEME,
} from "@/features/settings/lib/themes";
import { ENGINE_IDS } from "@/lib/search-providers";

export { autocompleteProviders, faviconResolvers };

export const SETTINGS_COOKIE_NAME = "adminsearch-settings";
const SETTINGS_COOKIE_VERSION = 7;
// Older cookie versions share the current shape and are rewritten on read.
const MIGRATABLE_SETTINGS_COOKIE_VERSIONS = new Set([1, 2, 3, 4, 5, 6]);

export type SettingsState = {
  locale: string;
  defaultTab: string;
  safeSearch: string;
  timeRange: string;
  autocomplete: string;
  faviconResolver: string;
  loadMoreCount: string;
  resultReuseMode: string;
  urlFormatting: string;
  uiLanguage: string;
  theme: AppearanceMode;
  colorTheme: ColorTheme;
  openInNewTab: boolean;
  infiniteScroll: boolean;
  showFavicons: boolean;
  showThumbnails: boolean;
  compactDensity: boolean;
  queryInTitle: boolean;
  trackerCleaner: boolean;
  storeDefaultsLocally: boolean;
  calculator: boolean;
  unitConverter: boolean;
  hashSearch: boolean;
  selfInfo: boolean;
  torCheck: boolean;
  timeZone: boolean;
};

export type ResultReuseMode = "fresh" | "cache";
export type UrlFormattingMode = "pretty" | "full" | "host";

export type EngineGroupKey = "general" | "images" | "videos" | "news";
export type EngineState = Record<EngineGroupKey, Set<string>>;

export const engineGroupKeys: readonly EngineGroupKey[] = [
  "general",
  "images",
  "videos",
  "news",
];

type StoredPreferencesPayload = {
  version: number;
  settings?: Partial<SettingsState>;
  engines?: Partial<Record<EngineGroupKey, string[]>>;
};

export const defaultSettingsState: SettingsState = {
  locale: "auto",
  defaultTab: "all",
  safeSearch: "0",
  timeRange: "any",
  autocomplete: "google",
  faviconResolver: "google",
  loadMoreCount: "20",
  resultReuseMode: "fresh",
  urlFormatting: "pretty",
  uiLanguage: "en",
  theme: DEFAULT_APPEARANCE_MODE,
  colorTheme: DEFAULT_COLOR_THEME,
  openInNewTab: true,
  infiniteScroll: true,
  showFavicons: true,
  showThumbnails: true,
  compactDensity: false,
  queryInTitle: false,
  trackerCleaner: false,
  storeDefaultsLocally: true,
  calculator: true,
  unitConverter: true,
  hashSearch: true,
  selfInfo: true,
  torCheck: false,
  timeZone: true,
};

/** Google serves the web tab only. */
const verticalEngines = ENGINE_IDS.filter((id) => id !== "google");

export const engineCatalog: Record<EngineGroupKey, readonly string[]> = {
  general: ENGINE_IDS,
  images: verticalEngines,
  videos: verticalEngines,
  news: verticalEngines,
};

export const defaultEngineState: EngineState = {
  general: new Set(engineCatalog.general),
  images: new Set(engineCatalog.images),
  videos: new Set(engineCatalog.videos),
  news: new Set(engineCatalog.news),
};

export type PersistedPreferences = {
  engines: EngineState;
  settings: SettingsState;
};

export type SearchPreferenceDefaults = {
  defaultTab: SearchTab;
  language?: string;
  safeSearch: 0 | 1 | 2;
  timeRange?: "day" | "month" | "year";
};

export type SearchInterfacePreferences = Pick<
  SettingsState,
  | "compactDensity"
  | "faviconResolver"
  | "infiniteScroll"
  | "openInNewTab"
  | "queryInTitle"
  | "showFavicons"
  | "showThumbnails"
> & {
  resultReuseMode: ResultReuseMode;
  urlFormatting: UrlFormattingMode;
};

export const searchLanguageOptions = [
  "auto",
  "en",
  "de",
  "fr",
  "es",
  "it",
  "en-US",
  "de-CH",
] as const;

const stringSettingOptions = {
  locale: searchLanguageOptions,
  defaultTab: ["all", "images", "videos", "news"],
  safeSearch: ["0", "1", "2"],
  timeRange: ["any", "day", "month", "year"],
  autocomplete: [...autocompleteProviders, "off"],
  faviconResolver: faviconResolvers,
  loadMoreCount: ["10", "20", "30", "40"],
  resultReuseMode: ["fresh", "cache"],
  urlFormatting: ["pretty", "full", "host"],
  uiLanguage: ["en", "de"],
  theme: appearanceModes,
  colorTheme: colorThemes.map(({ value }) => value),
} satisfies Record<
  {
    [K in keyof SettingsState]: SettingsState[K] extends string ? K : never;
  }[keyof SettingsState],
  readonly string[]
>;

function cloneEngineState(source: EngineState): EngineState {
  return {
    general: new Set(source.general),
    images: new Set(source.images),
    videos: new Set(source.videos),
    news: new Set(source.news),
  };
}

// Match whole historical presets, never just a single retired provider.
// A custom selection keeps its compatible members. Opt-outs stay empty.
const oldPresets: Record<EngineGroupKey, string[][]> = {
  general: [
    ["duckduckgo", "ddg definitions", "brave", "google", "startpage"],
    ["duckduckgo", "ddg definitions", "brave", "google cse", "startpage"],
    [
      "duckduckgo",
      "ddg definitions",
      "brave",
      "google cse",
      "mojeek",
      "startpage",
    ],
    // Up to version 6, before Google came back.
    ["duckduckgo", "brave", "startpage", "bing"],
    ["duckduckgo", "brave", "startpage", "mojeek", "bing"],
  ],
  images: [
    ["duckduckgo images", "brave.images", "google images", "startpage images"],
    [
      "duckduckgo images",
      "brave.images",
      "google cse images",
      "startpage images",
    ],
    ["duckduckgo images", "brave.images", "mojeek images", "startpage images"],
  ],
  videos: [["youtube"], ["youtube", "google videos"]],
  news: [
    [
      "google news",
      "startpage news",
      "wikinews",
      "brave.news",
      "duckduckgo news",
      "reuters",
      "yahoo news",
    ],
  ],
};

function sanitizeEngineSelection(
  group: EngineGroupKey,
  storedValue: unknown,
  legacy: boolean,
): Set<string> {
  if (!Array.isArray(storedValue)) return new Set(defaultEngineState[group]);
  const stored = new Set(
    storedValue.filter((value): value is string => typeof value === "string"),
  );
  if (
    legacy &&
    oldPresets[group].some(
      (preset) =>
        preset.length === stored.size && preset.every((id) => stored.has(id)),
    )
  ) {
    return new Set(defaultEngineState[group]);
  }
  const enabled = new Set<string>();
  for (const value of stored) {
    const id =
      legacy && group !== "general"
        ? value.replace(/[. ](images|videos|news)$/u, "")
        : value;
    if (engineCatalog[group].includes(id)) enabled.add(id);
  }
  // Mojeek was removed. A selection of nothing else would leave the tab
  // without an engine.
  if (enabled.size === 0 && stored.has("mojeek")) {
    return new Set(defaultEngineState[group]);
  }
  // Migrate image configurations that only had retired sources, or the
  // previously unavailable Google + DuckDuckGo image combination.
  if (
    legacy &&
    group === "images" &&
    stored.size > 0 &&
    (enabled.size === 0 ||
      (stored.size === 2 &&
        stored.has("duckduckgo images") &&
        stored.has("google images")))
  ) {
    return new Set(["bing", "brave"]);
  }
  return enabled;
}

function sanitizeSettings(stored: Partial<Record<string, unknown>>) {
  const settings: Record<string, unknown> = { ...defaultSettingsState };

  for (const [key, fallback] of Object.entries(defaultSettingsState)) {
    const value = stored[key];

    if (typeof fallback === "boolean") {
      if (typeof value === "boolean") {
        settings[key] = value;
      }
      continue;
    }

    const allowed: readonly string[] =
      stringSettingOptions[key as keyof typeof stringSettingOptions];
    const trimmed = typeof value === "string" ? value.trim() : "";

    if (allowed.includes(trimmed)) {
      settings[key] = trimmed;
    } else if (key === "autocomplete" && value !== undefined) {
      settings.autocomplete = "off";
    }
  }

  return settings as SettingsState;
}

export function normalizeResultReuseMode(
  value: string | undefined,
): ResultReuseMode {
  return value === "cache" ? "cache" : "fresh";
}

export function normalizeUrlFormattingMode(
  value: string | undefined,
): UrlFormattingMode {
  return value === "full" || value === "host" ? value : "pretty";
}

export function createDefaultPreferences(): PersistedPreferences {
  return {
    settings: { ...defaultSettingsState },
    engines: cloneEngineState(defaultEngineState),
  };
}

export function parsePreferencesCookie(
  rawValue: string | undefined,
): PersistedPreferences {
  const defaults = createDefaultPreferences();

  if (!rawValue) {
    return defaults;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(decodeURIComponent(rawValue));
  } catch {
    return defaults;
  }

  if (!parsed || typeof parsed !== "object") {
    return defaults;
  }

  const payload = parsed as StoredPreferencesPayload;

  if (
    payload.version !== SETTINGS_COOKIE_VERSION &&
    !MIGRATABLE_SETTINGS_COOKIE_VERSIONS.has(payload.version)
  ) {
    return defaults;
  }

  const stored = payload.engines ?? {};
  for (const group of engineGroupKeys) {
    defaults.engines[group] = sanitizeEngineSelection(
      group,
      stored[group],
      payload.version !== SETTINGS_COOKIE_VERSION,
    );
  }
  return {
    settings: sanitizeSettings(payload.settings ?? {}),
    engines: defaults.engines,
  };
}

export function preferencesCookieNeedsMigration(rawValue: string | undefined) {
  if (!rawValue) {
    return false;
  }

  let decoded = rawValue;

  try {
    decoded = decodeURIComponent(rawValue);
  } catch {
    // Keep the raw value so legacy markers can still be detected.
  }

  // Version 1 cookies stored engine tokens in the browser; rewrite them so the
  // secrets are dropped.
  if (decoded.includes('"engineTokens"')) {
    return true;
  }

  try {
    const payload = JSON.parse(decoded) as StoredPreferencesPayload;
    return MIGRATABLE_SETTINGS_COOKIE_VERSIONS.has(payload.version);
  } catch {
    return false;
  }
}

const settingKeys = Object.keys(defaultSettingsState) as Array<
  keyof SettingsState
>;

export function samePreferences(
  left: PersistedPreferences,
  right: PersistedPreferences,
) {
  return (
    settingKeys.every((key) => left.settings[key] === right.settings[key]) &&
    engineGroupKeys.every((group) =>
      engineCatalog[group].every(
        (engine) =>
          left.engines[group].has(engine) === right.engines[group].has(engine),
      ),
    )
  );
}

/**
 * Applies the edits made since `base` to the preferences stored by now, so a
 * page that has been open for a while only writes what was changed on it.
 */
export function rebasePreferences(
  base: PersistedPreferences,
  edited: PersistedPreferences,
  stored: PersistedPreferences,
): PersistedPreferences {
  const engines = cloneEngineState(stored.engines);

  for (const group of engineGroupKeys) {
    for (const engine of engineCatalog[group]) {
      const enabled = edited.engines[group].has(engine);

      if (enabled === base.engines[group].has(engine)) {
        continue;
      }

      if (enabled) {
        engines[group].add(engine);
      } else {
        engines[group].delete(engine);
      }
    }
  }

  const editedSettings = Object.fromEntries(
    settingKeys
      .filter((key) => edited.settings[key] !== base.settings[key])
      .map((key) => [key, edited.settings[key]]),
  );

  return { settings: { ...stored.settings, ...editedSettings }, engines };
}

export function serializePreferencesCookie(
  value: PersistedPreferences,
): string {
  const payload: StoredPreferencesPayload = {
    version: SETTINGS_COOKIE_VERSION,
    settings: sanitizeSettings(value.settings),
    engines: {
      general: [...value.engines.general],
      images: [...value.engines.images],
      videos: [...value.engines.videos],
      news: [...value.engines.news],
    },
  };

  return encodeURIComponent(JSON.stringify(payload));
}

/** A provider or locale change invalidates suggestions without resetting the input. */
export function getAutocompleteScope({
  autocomplete,
  locale,
}: Pick<SettingsState, "autocomplete" | "locale">) {
  if (!autocompleteProviders.some((provider) => provider === autocomplete))
    return null;
  return `${autocomplete}/${locale}`;
}

export function getSearchPreferenceDefaults(
  settings: SettingsState,
): SearchPreferenceDefaults {
  return {
    defaultTab:
      settings.defaultTab === "images" ||
      settings.defaultTab === "videos" ||
      settings.defaultTab === "news"
        ? settings.defaultTab
        : "all",
    language: settings.locale === "auto" ? undefined : settings.locale,
    safeSearch:
      settings.safeSearch === "1" ? 1 : settings.safeSearch === "2" ? 2 : 0,
    timeRange:
      settings.timeRange === "day" ||
      settings.timeRange === "month" ||
      settings.timeRange === "year"
        ? settings.timeRange
        : undefined,
  };
}

export function getEngineGroupForTab(tab: SearchTab): EngineGroupKey {
  return tab === "all" ? "general" : tab;
}

export function getResultsPerPage(settings: SettingsState) {
  const parsed = Number.parseInt(settings.loadMoreCount, 10);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    return Number.parseInt(defaultSettingsState.loadMoreCount, 10);
  }

  return parsed;
}

export function getEnabledEnginesForTab(engines: EngineState, tab: SearchTab) {
  return [...engines[getEngineGroupForTab(tab)]];
}

export function getSearchInterfacePreferences(
  settings: SettingsState,
): SearchInterfacePreferences {
  return {
    compactDensity: settings.compactDensity,
    faviconResolver: settings.faviconResolver,
    infiniteScroll: settings.infiniteScroll,
    openInNewTab: settings.openInNewTab,
    queryInTitle: settings.queryInTitle,
    resultReuseMode: normalizeResultReuseMode(settings.resultReuseMode),
    showFavicons: settings.showFavicons,
    showThumbnails: settings.showThumbnails,
    urlFormatting: normalizeUrlFormattingMode(settings.urlFormatting),
  };
}
