"use client";

import { useEffect, useState } from "react";

import {
  type PersistedPreferences,
  parsePreferencesCookie,
  preferencesCookieNeedsMigration,
  SETTINGS_COOKIE_NAME,
  SETTINGS_PERSIST_MODE_STORAGE_KEY,
  SETTINGS_SYNC_EVENT,
  SETTINGS_SYNC_STORAGE_KEY,
  serializePreferencesCookie,
  UI_LANGUAGE_STORAGE_KEY,
} from "@/features/settings/lib/preferences";

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365;

type PersistPreferencesCookieOptions = {
  persistent?: boolean;
};

type StorageKind = "localStorage" | "sessionStorage";

// Storage access throws when the browser blocks site data, so every read and
// write degrades to a no-op instead of breaking the page.
function readStorage(kind: StorageKind, key: string) {
  try {
    return window[kind].getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(kind: StorageKind, key: string, value: string | null) {
  try {
    if (value === null) {
      window[kind].removeItem(key);
    } else {
      window[kind].setItem(key, value);
    }
  } catch {
    // Ignore unavailable storage; the settings cookie remains authoritative.
  }
}

/** Stores a value in the storage matching the persistence mode and clears the other. */
function writeModeStorage(key: string, value: string, persistent: boolean) {
  writeStorage(persistent ? "localStorage" : "sessionStorage", key, value);
  writeStorage(persistent ? "sessionStorage" : "localStorage", key, null);
}

export function persistPreferencesCookie(
  value: PersistedPreferences,
  options?: PersistPreferencesCookieOptions,
) {
  const persistent = options?.persistent ?? true;

  // biome-ignore lint/suspicious/noDocumentCookie: Browser-local settings persistence intentionally uses a cookie so server-rendered routes can read defaults too.
  document.cookie = [
    `${SETTINGS_COOKIE_NAME}=${serializePreferencesCookie(value)}`,
    "Path=/",
    "SameSite=Lax",
    ...(persistent ? [`Max-Age=${ONE_YEAR_IN_SECONDS}`] : []),
  ].join("; ");
}

export function persistSettingsStorageMode(persistent: boolean) {
  writeModeStorage(
    SETTINGS_PERSIST_MODE_STORAGE_KEY,
    persistent ? "persistent" : "session",
    persistent,
  );
}

export function getPersistedSettingsStorageMode() {
  return (
    readStorage("localStorage", SETTINGS_PERSIST_MODE_STORAGE_KEY) ===
      "persistent" ||
    readStorage("sessionStorage", SETTINGS_PERSIST_MODE_STORAGE_KEY) !==
      "session"
  );
}

export function persistUiLanguagePreference(
  language: string,
  persistent: boolean,
) {
  writeModeStorage(UI_LANGUAGE_STORAGE_KEY, language, persistent);
}

export function readUiLanguagePreference() {
  return (
    readStorage("localStorage", UI_LANGUAGE_STORAGE_KEY) ??
    readStorage("sessionStorage", UI_LANGUAGE_STORAGE_KEY)
  );
}

function readCookieValue(name: string) {
  const prefix = `${name}=`;

  for (const part of document.cookie.split(";")) {
    const cookie = part.trim();

    if (cookie.startsWith(prefix)) {
      return cookie.slice(prefix.length);
    }
  }

  return undefined;
}

export function readPersistedPreferencesFromBrowser() {
  const rawValue = readCookieValue(SETTINGS_COOKIE_NAME);
  const preferences = parsePreferencesCookie(rawValue);

  if (preferencesCookieNeedsMigration(rawValue)) {
    persistPreferencesCookie(preferences, {
      persistent: getPersistedSettingsStorageMode(),
    });
  }

  return preferences;
}

export function useSyncedPreferences(initialPreferences: PersistedPreferences) {
  const [browserPreferences, setBrowserPreferences] =
    useState<PersistedPreferences>();

  useEffect(() => {
    function syncPreferencesFromBrowser() {
      setBrowserPreferences(readPersistedPreferencesFromBrowser());
    }

    function handleStorage(event: StorageEvent) {
      if (event.key === SETTINGS_SYNC_STORAGE_KEY) {
        syncPreferencesFromBrowser();
      }
    }

    // A document restored from the back-forward cache missed changes
    // broadcast while it was suspended, including suggestion opt-outs.
    function handlePageShow(event: PageTransitionEvent) {
      if (event.persisted) syncPreferencesFromBrowser();
    }
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener(SETTINGS_SYNC_EVENT, syncPreferencesFromBrowser);
    window.addEventListener("storage", handleStorage);

    return () => {
      window.removeEventListener(
        SETTINGS_SYNC_EVENT,
        syncPreferencesFromBrowser,
      );
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, []);

  return browserPreferences ?? initialPreferences;
}

export function broadcastSettingsSync() {
  window.dispatchEvent(new Event(SETTINGS_SYNC_EVENT));
  // Other tabs observe this write through the `storage` event.
  writeStorage("localStorage", SETTINGS_SYNC_STORAGE_KEY, `${Date.now()}`);
}
