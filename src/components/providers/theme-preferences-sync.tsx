"use client";

import { useEffect } from "react";

import { useThemeTransition } from "@/components/providers/use-theme-transition";
import {
  readPersistedPreferencesFromBrowser,
  subscribeToPreferences,
  updateStoredSettings,
} from "@/features/settings/lib/preferences-client";
import { isAppearanceMode } from "@/features/settings/lib/themes";

/** Keeps the page's appearance and the settings cookie in step. */
export function ThemePreferencesSync() {
  const { setTheme, theme } = useThemeTransition();

  useEffect(() => {
    if (
      theme &&
      isAppearanceMode(theme) &&
      readPersistedPreferencesFromBrowser().settings.theme !== theme
    ) {
      updateStoredSettings({ theme });
    }
  }, [theme]);

  useEffect(
    () =>
      subscribeToPreferences(() => {
        const { settings } = readPersistedPreferencesFromBrowser();

        if (settings.theme !== theme) {
          setTheme(settings.theme);
        }
      }),
    [setTheme, theme],
  );

  return null;
}
