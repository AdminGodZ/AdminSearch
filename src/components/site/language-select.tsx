"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import {
  readPersistedPreferencesFromBrowser,
  subscribeToPreferences,
  updateStoredSettings,
} from "@/features/settings/lib/preferences-client";
import {
  type AppLocale,
  defaultLocale,
  isAppLocale,
  locales,
} from "@/i18n/config";

export function LanguageSelect() {
  const locale = useLocale();
  const t = useTranslations("LanguageSelect");
  const router = useRouter();
  const activeLocale = isAppLocale(locale) ? locale : defaultLocale;
  const [language, setLanguage] = useState<AppLocale>(activeLocale);

  useEffect(() => {
    // The server picks the language from the settings cookie, so a page in
    // another language is rendered again. This covers changes made in the
    // settings, in another tab and while an earlier refresh was still loading.
    function followStoredLanguage() {
      const { uiLanguage } = readPersistedPreferencesFromBrowser().settings;

      if (uiLanguage !== activeLocale) {
        router.refresh();
      }
    }

    setLanguage(activeLocale);
    followStoredLanguage();

    return subscribeToPreferences(followStoredLanguage);
  }, [activeLocale, router]);

  function onValueChange(value: string) {
    if (isAppLocale(value) && updateStoredSettings({ uiLanguage: value })) {
      setLanguage(value);
    }
  }

  return (
    <Select value={language} onValueChange={onValueChange}>
      <SelectTrigger
        aria-label={t("label")}
        className="h-9 gap-1 bg-transparent px-3 text-[13px] font-normal hover:bg-transparent hover:text-foreground data-[state=open]:bg-transparent"
      >
        {t(`names.${language}`)}
      </SelectTrigger>
      <SelectContent side="top">
        {locales.map((option) => (
          <SelectItem key={option} value={option} lang={option}>
            {t(`names.${option}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
