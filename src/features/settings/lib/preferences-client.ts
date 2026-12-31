"use client";

import { useSyncExternalStore } from "react";

import {
  type EngineGroupKey,
  type PersistedPreferences,
  parsePreferencesCookie,
  preferencesCookieNeedsMigration,
  SETTINGS_COOKIE_NAME,
  type SettingsState,
  samePreferences,
  serializePreferencesCookie,
} from "@/features/settings/lib/preferences";

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365;
const SYNC_EVENT = "adminsearch:settings-sync";
const SYNC_STORAGE_KEY = "adminsearch-settings-sync";

function readPreferencesCookie() {
  const prefix = `${SETTINGS_COOKIE_NAME}=`;

  for (const part of document.cookie.split(";")) {
    const cookie = part.trim();

    if (cookie.startsWith(prefix)) {
      return cookie.slice(prefix.length);
    }
  }

  return undefined;
}

/** Returns whether the browser kept the cookie. */
function writePreferencesCookie(preferences: PersistedPreferences) {
  const value = serializePreferencesCookie(preferences);

  // biome-ignore lint/suspicious/noDocumentCookie: Browser-local settings persistence intentionally uses a cookie so server-rendered routes can read defaults too.
  document.cookie = [
    `${SETTINGS_COOKIE_NAME}=${value}`,
    "Path=/",
    "SameSite=Lax",
    ...(preferences.settings.storeDefaultsLocally
      ? [`Max-Age=${ONE_YEAR_IN_SECONDS}`]
      : []),
  ].join("; ");

  return readPreferencesCookie() === value;
}

export function readPersistedPreferencesFromBrowser() {
  const rawValue = readPreferencesCookie();
  const preferences = parsePreferencesCookie(rawValue);

  if (preferencesCookieNeedsMigration(rawValue)) {
    writePreferencesCookie(preferences);
  }

  return preferences;
}

/**
 * Saves the preferences and tells this and every other tab. Returns false when
 * the browser refuses the cookie, in which case nothing has changed.
 */
export function storePreferences(preferences: PersistedPreferences) {
  if (!writePreferencesCookie(preferences)) {
    return false;
  }

  window.dispatchEvent(new Event(SYNC_EVENT));

  try {
    // Other tabs observe this write through the `storage` event.
    window.localStorage.setItem(SYNC_STORAGE_KEY, `${Date.now()}`);
  } catch {
    // Storage can be blocked; other tabs then catch up on their next load.
  }

  return true;
}

export function updateStoredSettings(changes: Partial<SettingsState>) {
  const { engines, settings } = readPersistedPreferencesFromBrowser();

  return storePreferences({ engines, settings: { ...settings, ...changes } });
}

export function updateStoredEngine(
  group: EngineGroupKey,
  engine: string,
  enabled: boolean,
) {
  const { engines, settings } = readPersistedPreferencesFromBrowser();
  const selected = new Set(engines[group]);

  if (enabled) {
    selected.add(engine);
  } else {
    selected.delete(engine);
  }

  return storePreferences({
    engines: { ...engines, [group]: selected },
    settings,
  });
}

/** Calls the listener whenever the stored preferences may have changed. */
export function subscribeToPreferences(listener: () => void) {
  function handleStorage(event: StorageEvent) {
    if (event.key === SYNC_STORAGE_KEY) listener();
  }

  // A document restored from the back-forward cache missed changes
  // broadcast while it was suspended, including suggestion opt-outs.
  function handlePageShow(event: PageTransitionEvent) {
    if (event.persisted) listener();
  }

  window.addEventListener(SYNC_EVENT, listener);
  window.addEventListener("storage", handleStorage);
  window.addEventListener("pageshow", handlePageShow);

  return () => {
    window.removeEventListener(SYNC_EVENT, listener);
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener("pageshow", handlePageShow);
  };
}

let snapshot:
  | { rawValue: string | undefined; preferences: PersistedPreferences }
  | undefined;

function getPreferencesSnapshot() {
  const rawValue = readPreferencesCookie();

  if (!snapshot || snapshot.rawValue !== rawValue) {
    snapshot = { rawValue, preferences: parsePreferencesCookie(rawValue) };
  }

  return snapshot.preferences;
}

/**
 * The stored preferences, which can be newer than the ones the page was
 * rendered with: going back restores a page from before a settings change.
 */
export function useSyncedPreferences(initialPreferences: PersistedPreferences) {
  const stored = useSyncExternalStore(
    subscribeToPreferences,
    getPreferencesSnapshot,
    () => initialPreferences,
  );

  return samePreferences(initialPreferences, stored)
    ? initialPreferences
    : stored;
}
