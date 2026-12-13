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

export { autocompleteProviders, faviconResolvers };

export const SETTINGS_COOKIE_NAME = "adminsearch-settings";
export const UI_LANGUAGE_STORAGE_KEY = "adminsearch-language";
export const SETTINGS_PERSIST_MODE_STORAGE_KEY = "adminsearch-settings-persist";
export const SETTINGS_SYNC_EVENT = "adminsearch:settings-sync";
export const SETTINGS_SYNC_STORAGE_KEY = "adminsearch-settings-sync";
const SETTINGS_COOKIE_VERSION = 5;
// Older cookie versions share the current shape and are rewritten on read.
const MIGRATABLE_SETTINGS_COOKIE_VERSIONS = new Set([1, 2, 3, 4]);

export type SettingsState = {
  locale: string;
  defaultTab: string;
  safeSearch: string;
  timeRange: string;
  autocomplete: string;
  faviconResolver: string;
  httpMethod: string;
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
  imageProxy: boolean;
  trackerCleaner: boolean;
  doiRewrite: boolean;
  storeDefaultsLocally: boolean;
  calculator: boolean;
  unitConverter: boolean;
  hashSearch: boolean;
  selfInfo: boolean;
  torCheck: boolean;
  timeZone: boolean;
};

export type ResultReuseMode = "fresh" | "cache";
export type HttpMethod = "get" | "post";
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
  httpMethod: "get",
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
  imageProxy: false,
  trackerCleaner: false,
  doiRewrite: false,
  storeDefaultsLocally: true,
  calculator: true,
  unitConverter: true,
  hashSearch: true,
  selfInfo: true,
  torCheck: false,
  timeZone: true,
};

// Keep existing cookie identifiers for users who selected these engines.
export const imageEngineNames = {
  duckduckgo: "duckduckgo images",
  brave: "brave.images",
  startpage: "startpage images",
  mojeek: "mojeek images",
} as const;

export const engineCatalog: Record<EngineGroupKey, string[]> = {
  general: [
    "bing",
    "brave",
    "duckduckgo",
    "google",
    "google cse",
    "mojeek",
    "qwant",
    "startpage",
    "yahoo",
    "ddg definitions",
    "wikidata",
    "wikipedia",
    "wolframalpha",
    "yandex",
  ],
  images: Object.values(imageEngineNames),
  videos: [
    "bing videos",
    "brave.videos",
    "google videos",
    "qwant videos",
    "duckduckgo videos",
    "dailymotion",
    "youtube",
  ],
  news: [
    "mojeek news",
    "startpage news",
    "wikinews",
    "bing news",
    "brave.news",
    "duckduckgo news",
    "google news",
    "qwant news",
    "reuters",
    "yahoo news",
  ],
};

export const defaultEngineState: EngineState = {
  general: new Set([
    "duckduckgo",
    "ddg definitions",
    "brave",
    "google cse",
    "mojeek",
    "startpage",
  ]),
  images: new Set(engineCatalog.images),
  videos: new Set(["youtube", "google videos"]),
  news: new Set([
    "google news",
    "startpage news",
    "wikinews",
    "brave.news",
    "duckduckgo news",
    "reuters",
    "yahoo news",
  ]),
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

export type SearchRuntimePreferences = {
  autocomplete: string;
  disabledPlugins: string[];
  enabledEngines: string[];
  enabledPlugins: string[];
  engineTokens?: string[];
  faviconResolver: string;
  httpMethod: HttpMethod;
  imageProxy: boolean;
  resultsPerPage: number;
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

const PLUGIN_SETTING_MAP = {
  calculator: "calculator",
  hash_plugin: "hashSearch",
  self_info: "selfInfo",
  tor_check: "torCheck",
  unit_converter: "unitConverter",
  time_zone: "timeZone",
  tracker_url_remover: "trackerCleaner",
  oa_doi_rewrite: "doiRewrite",
} as const satisfies Record<string, keyof SettingsState>;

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
  autocomplete: autocompleteProviders,
  faviconResolver: faviconResolvers,
  httpMethod: ["get", "post"],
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

export function cloneEngineState(source: EngineState): EngineState {
  return {
    general: new Set(source.general),
    images: new Set(source.images),
    videos: new Set(source.videos),
    news: new Set(source.news),
  };
}

function sanitizeEngineSelection(
  group: EngineGroupKey,
  storedValue: unknown,
  fallback: Set<string>,
) {
  if (!Array.isArray(storedValue)) {
    return new Set(fallback);
  }

  return new Set(
    storedValue.filter(
      (engine): engine is string =>
        typeof engine === "string" && engineCatalog[group].includes(engine),
    ),
  );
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
    }
  }

  return settings as SettingsState;
}

export function normalizeResultReuseMode(
  value: string | undefined,
): ResultReuseMode {
  return value === "cache" ? "cache" : "fresh";
}

export function normalizeHttpMethod(value: string | undefined): HttpMethod {
  return value === "post" ? "post" : "get";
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

  const engines = payload.engines ?? {};
  // Old image selections containing retired SearXNG providers cannot be
  // reproduced natively. Migrate those to the four native defaults once.
  // Preserve explicit opt-outs and selections containing only supported IDs.
  const migrateImages =
    payload.version < SETTINGS_COOKIE_VERSION &&
    Array.isArray(engines.images) &&
    engines.images.some((id) =>
      [
        "bing images",
        "google images",
        "google cse images",
        "qwant images",
        "yandex images",
      ].includes(id),
    );

  return {
    settings: sanitizeSettings(payload.settings ?? {}),
    engines: {
      general: sanitizeEngineSelection(
        "general",
        engines.general,
        defaults.engines.general,
      ),
      images: sanitizeEngineSelection(
        "images",
        migrateImages ? undefined : engines.images,
        defaults.engines.images,
      ),
      videos: sanitizeEngineSelection(
        "videos",
        engines.videos,
        defaults.engines.videos,
      ),
      news: sanitizeEngineSelection(
        "news",
        engines.news,
        defaults.engines.news,
      ),
    },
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

export function getSearchPreferenceDefaults(
  settings: SettingsState,
): SearchPreferenceDefaults {
  const baseLanguage =
    settings.locale === "auto"
      ? undefined
      : settings.locale.includes("-")
        ? settings.locale.split("-")[0]
        : settings.locale;

  return {
    defaultTab:
      settings.defaultTab === "images" ||
      settings.defaultTab === "videos" ||
      settings.defaultTab === "news"
        ? settings.defaultTab
        : "all",
    language: baseLanguage,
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

export function getPluginPreferenceState(settings: SettingsState) {
  const enabledPlugins: string[] = [];
  const disabledPlugins: string[] = [];

  for (const [pluginId, settingKey] of Object.entries(PLUGIN_SETTING_MAP)) {
    if (settings[settingKey]) {
      enabledPlugins.push(pluginId);
    } else {
      disabledPlugins.push(pluginId);
    }
  }

  return {
    enabledPlugins,
    disabledPlugins,
  };
}

export function getSearchRuntimePreferences(
  settings: SettingsState,
  engines: EngineState,
  tab: SearchTab,
): SearchRuntimePreferences {
  const pluginState = getPluginPreferenceState(settings);

  return {
    autocomplete: settings.autocomplete,
    disabledPlugins: pluginState.disabledPlugins,
    enabledEngines: getEnabledEnginesForTab(engines, tab),
    enabledPlugins: pluginState.enabledPlugins,
    faviconResolver: settings.faviconResolver,
    httpMethod: normalizeHttpMethod(settings.httpMethod),
    imageProxy: settings.imageProxy,
    resultsPerPage: getResultsPerPage(settings),
  };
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
