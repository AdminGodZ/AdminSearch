"use client";

import { useEffect } from "react";

import { useThemeTransition } from "@/components/providers/use-theme-transition";
import {
  readPersistedPreferencesFromBrowser,
  subscribeToPreferences,
  updateStoredSettings,
} from "@/features/settings/lib/preferences-client";
import {
  applyColorTheme,
  isAppearanceMode,
} from "@/features/settings/lib/themes";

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

  useEffect(() => {
    // Another tab may have changed it while this page was loading.
    applyColorTheme(readPersistedPreferencesFromBrowser().settings.colorTheme);
  }, []);

  useEffect(
    () =>
      subscribeToPreferences(() => {
        const { settings } = readPersistedPreferencesFromBrowser();

        applyColorTheme(settings.colorTheme);

        if (settings.theme !== theme) {
          setTheme(settings.theme);
        }
      }),
    [setTheme, theme],
  );

  return null;
}
