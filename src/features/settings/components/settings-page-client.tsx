"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { EngineTable } from "@/features/settings/components/engine-table";
import type { SettingsProps } from "@/features/settings/components/setting-rows";
import {
  AnswersSection,
  AppearanceSection,
  PrivacySection,
  ResultsSection,
  SearchSection,
} from "@/features/settings/components/settings-sections";
import { useActiveSection } from "@/features/settings/components/use-active-section";
import {
  createDefaultPreferences,
  type EngineGroupKey,
  type PersistedPreferences,
  samePreferences,
} from "@/features/settings/lib/preferences";
import {
  storePreferences,
  updateStoredEngine,
  updateStoredSettings,
  useSyncedPreferences,
} from "@/features/settings/lib/preferences-client";
import { cn } from "@/lib/utils";

const sectionIds = [
  "appearance",
  "search",
  "results",
  "engines",
  "answers",
  "privacy",
] as const;
type SectionId = (typeof sectionIds)[number];

function SectionNav() {
  const t = useTranslations("Settings");
  const { active, goTo } = useActiveSection(sectionIds);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    // On phones the sections are one row that is wider than the screen.
    const nav = navRef.current;
    const link = nav?.querySelector(`[href="#${active}"]`);

    if (nav && link) {
      const { left, width } = link.getBoundingClientRect();
      const start = nav.getBoundingClientRect().left;
      nav.scrollBy({ left: left - start - (nav.clientWidth - width) / 2 });
    }
  }, [active]);

  return (
    <nav
      ref={navRef}
      aria-label={t("sectionsAria")}
      className="sticky top-0 z-10 -mx-4 mt-5 flex gap-0.5 overflow-x-auto bg-background px-2.5 py-2 [scrollbar-width:none] md:top-6 md:mx-0 md:mt-9 md:mr-8 md:-ml-3 md:flex-col md:self-start md:overflow-visible md:p-0"
    >
      {sectionIds.map((id) => (
        <a
          key={id}
          href={`#${id}`}
          aria-current={id === active ? "true" : undefined}
          onClick={(event) => goTo(event, id)}
          className={cn(
            "flex h-9 shrink-0 items-center rounded-full px-3 text-sm font-medium transition-colors",
            id === active
              ? "bg-selected text-selected-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t(`${id}.title`)}
        </a>
      ))}
    </nav>
  );
}

function Section({ children, id }: { children: ReactNode; id: SectionId }) {
  const t = useTranslations("Settings");
  const descriptionKey = `${id}.description`;

  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      className="scroll-mt-16 md:scroll-mt-6"
    >
      <h2
        id={`${id}-title`}
        className="text-xl leading-7 font-semibold tracking-[-0.02em]"
      >
        {t(`${id}.title`)}
      </h2>
      {t.has(descriptionKey) ? (
        <p className="mt-1 text-sm leading-6 text-pretty text-muted-foreground">
          {t(descriptionKey)}
        </p>
      ) : null}
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

/** What everything goes back to. Nobody should have to find their language. */
function getResetPreferences(uiLanguage: string): PersistedPreferences {
  const { engines, settings } = createDefaultPreferences();
  return { engines, settings: { ...settings, uiLanguage } };
}

/** One page for all settings, so nothing has to be looked for behind a tab. */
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
  const preferences = useSyncedPreferences(initialPreferences);
  const { engines, settings } = preferences;
  const [saveFailed, setSaveFailed] = useState(false);
  /** The settings from before they were reset, until the next change. */
  const [replaced, setReplaced] = useState<PersistedPreferences>();
  const isChanged = !samePreferences(
    preferences,
    getResetPreferences(settings.uiLanguage),
  );

  function finish(isSaved: boolean, before?: PersistedPreferences) {
    setSaveFailed(!isSaved);
    if (isSaved) setReplaced(before);
  }

  const props: SettingsProps = {
    settings,
    save: (changes) => finish(updateStoredSettings(changes)),
  };

  return (
    <div className="grid flex-1 grid-cols-1 content-start px-4 pt-6 pb-16 md:grid-cols-[180px_minmax(0,652px)] md:px-6 md:pt-8">
      <div className="md:col-start-2">
        <h1 className="text-[32px] leading-10 font-semibold tracking-[-0.03em]">
          {t("title")}
        </h1>
        <p className="mt-1 text-[15px] leading-6 text-muted-foreground">
          {t("subtitle")}
        </p>
      </div>

      <SectionNav />

      <div className="mt-5 min-w-0 space-y-14 md:col-start-2 md:mt-10">
        <Section id="appearance">
          <AppearanceSection {...props} />
        </Section>
        <Section id="search">
          <SearchSection {...props} />
        </Section>
        <Section id="results">
          <ResultsSection
            {...props}
            hasGoogle={engines.general.has("google")}
          />
        </Section>
        <Section id="engines">
          <EngineTable
            engines={engines}
            highlighted={initialEngineGroup}
            onToggle={(group, engine, enabled) =>
              finish(updateStoredEngine(group, engine, enabled))
            }
          />
        </Section>
        <Section id="answers">
          <AnswersSection {...props} />
        </Section>
        <Section id="privacy">
          <PrivacySection {...props} />
        </Section>

        {isChanged || replaced ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              type="button"
              onClick={() =>
                replaced
                  ? finish(storePreferences(replaced))
                  : finish(
                      storePreferences(
                        getResetPreferences(settings.uiLanguage),
                      ),
                      preferences,
                    )
              }
            >
              {t(replaced ? "reset.undo" : "reset.all")}
            </Button>
            <p
              role="status"
              className="text-[13px] leading-5 text-muted-foreground"
            >
              {t(replaced ? "reset.done" : "reset.description")}
            </p>
          </div>
        ) : null}
      </div>

      {saveFailed ? (
        // The change can be made far down the page, so this follows.
        <p
          role="alert"
          className="appear fixed inset-x-4 bottom-4 z-20 mx-auto w-fit rounded-3xl bg-primary px-5 py-3 text-sm leading-5 text-pretty text-primary-foreground shadow-pop"
        >
          {t("saveFailed")}
        </p>
      ) : null}
    </div>
  );
}
