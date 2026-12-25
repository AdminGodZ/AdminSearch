"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  readPersistedPreferencesFromBrowser,
  subscribeToPreferences,
  updateStoredSettings,
} from "@/features/settings/lib/preferences-client";
import { type AppLocale, defaultLocale, isAppLocale } from "@/i18n/config";
import { cn } from "@/lib/utils";

type LanguageSelectProps = {
  className?: string;
};

export function LanguageSelect({ className }: LanguageSelectProps) {
  const locale = useLocale();
  const common = useTranslations("Common");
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
        variant="chrome"
        size="header"
        className={cn(
          "w-auto min-w-0 cursor-pointer justify-center gap-1 border bg-clip-padding px-2 sm:gap-2 sm:pl-4 sm:pr-3 text-sm font-normal *:data-[slot=select-value]:flex-none",
          className,
        )}
        aria-label={t("label")}
      >
        <SelectValue>
          <span className="sm:hidden">{language.toUpperCase()}</span>
          <span className="hidden sm:inline">
            {common(`languages.${language}`)}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="center" className="min-w-28 p-1">
        <SelectGroup className="p-0">
          <SelectItem value="en">{common("languages.en")}</SelectItem>
          <SelectItem value="de">{common("languages.de")}</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
