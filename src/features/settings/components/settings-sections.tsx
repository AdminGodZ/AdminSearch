"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { formatEngineName } from "@/features/search/lib/result-engines";
import { ResultPreview } from "@/features/settings/components/result-preview";
import {
  PlaceRow,
  SegmentedRow,
  SelectRow,
  type SettingsProps,
  SwitchRow,
} from "@/features/settings/components/setting-rows";
import { ThemePicker } from "@/features/settings/components/theme-picker";
import {
  autocompleteProviders,
  faviconResolvers,
  searchLanguageOptions,
  unitSystems,
} from "@/features/settings/lib/preferences";
import { locales } from "@/i18n/config";

const OFF = "off";

/** Settings below each other, with a thin line between them. */
function Rows({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-border">{children}</div>;
}

/** Options whose names are the same everywhere in the app. */
function useCommonOptions() {
  const t = useTranslations("Common");
  return (group: string, values: readonly string[]) =>
    values.map((value) => ({ value, label: t(`${group}.${value}`) }));
}

/** Providers of something that can also be turned off. */
function useProviderOptions(ids: readonly string[]) {
  const t = useTranslations("Settings");
  return [
    { value: OFF, label: t("off") },
    ...ids.map((value) => ({ value, label: formatEngineName(value) })),
  ];
}

export function AppearanceSection({ save, settings }: SettingsProps) {
  const options = useCommonOptions();

  return (
    <>
      <div className="pt-4 pb-2">
        <ThemePicker
          value={settings.theme}
          onChange={(theme) => save({ theme })}
        />
      </div>
      <Rows>
        <SegmentedRow
          messageKey="appearance.uiLanguage"
          value={settings.uiLanguage}
          onChange={(uiLanguage) => save({ uiLanguage })}
          options={options("languages", locales)}
        />
        <SegmentedRow
          messageKey="appearance.units"
          value={settings.units}
          onChange={(units) => save({ units })}
          options={options("units", unitSystems)}
        />
      </Rows>
    </>
  );
}

export function SearchSection(props: SettingsProps) {
  const { save, settings } = props;
  const common = useTranslations("Common");
  const options = useCommonOptions();
  const providers = useProviderOptions(autocompleteProviders);

  return (
    <Rows>
      <SelectRow
        messageKey="search.locale"
        value={settings.locale}
        onChange={(locale) => save({ locale })}
        options={searchLanguageOptions.map((value) => ({
          value,
          label: common(`languages.${value.replace("-", "")}`),
        }))}
      />
      <PlaceRow {...props} />
      <SelectRow
        messageKey="search.autocomplete"
        value={settings.autocomplete}
        onChange={(autocomplete) => save({ autocomplete })}
        options={providers}
      />
      <SegmentedRow
        messageKey="search.safeSearch"
        value={settings.safeSearch}
        onChange={(safeSearch) => save({ safeSearch })}
        options={["off", "moderate", "strict"].map((level, index) => ({
          value: String(index),
          label: common(`safeSearch.${level}`),
        }))}
      />
      <SelectRow
        messageKey="search.timeRange"
        value={settings.timeRange}
        onChange={(timeRange) => save({ timeRange })}
        options={options("timeRanges", ["any", "day", "month", "year"])}
      />
      <SegmentedRow
        messageKey="search.defaultTab"
        value={settings.defaultTab}
        onChange={(defaultTab) => save({ defaultTab })}
        options={options("tabs", ["all", "images", "videos", "news"])}
      />
    </Rows>
  );
}

export function ResultsSection({
  hasGoogle,
  ...props
}: SettingsProps & {
  /** Whether Google is asked, which writes the AI answer. */
  hasGoogle: boolean;
}) {
  const { save, settings } = props;
  const t = useTranslations("Settings");
  const options = useCommonOptions();
  const providers = useProviderOptions(faviconResolvers);

  return (
    <>
      <div className="border-b border-border pt-4 pb-3">
        <ResultPreview settings={settings} />
      </div>
      <Rows>
        <SelectRow
          messageKey="results.favicons"
          value={settings.showFavicons ? settings.faviconResolver : OFF}
          onChange={(value) =>
            save(
              value === OFF
                ? { showFavicons: false }
                : { showFavicons: true, faviconResolver: value },
            )
          }
          options={providers}
        />
        <SegmentedRow
          messageKey="results.urlFormatting"
          value={settings.urlFormatting}
          onChange={(urlFormatting) => save({ urlFormatting })}
          options={options("urlFormats", ["pretty", "full", "host"])}
        />
        <SwitchRow
          {...props}
          messageKey="results.compactDensity"
          setting="compactDensity"
        />
        <SwitchRow
          {...props}
          messageKey="results.showThumbnails"
          setting="showThumbnails"
        />
        <SwitchRow
          {...props}
          messageKey="results.aiAnswer"
          setting="aiAnswer"
          description={
            hasGoogle ? undefined : t("results.aiAnswerWithoutGoogle")
          }
        />
        <SwitchRow
          {...props}
          messageKey="results.openInNewTab"
          setting="openInNewTab"
        />
        <SwitchRow
          {...props}
          messageKey="results.infiniteScroll"
          setting="infiniteScroll"
        />
        <SegmentedRow
          messageKey="results.loadMoreCount"
          value={settings.loadMoreCount}
          onChange={(loadMoreCount) => save({ loadMoreCount })}
          options={["10", "20", "30", "40"].map((value) => ({
            value,
            label: value,
          }))}
        />
        <SegmentedRow
          messageKey="results.resultReuse"
          value={settings.resultReuseMode}
          onChange={(resultReuseMode) => save({ resultReuseMode })}
          options={["fresh", "cache"].map((value) => ({
            value,
            label: t(`results.reuse.${value}`),
          }))}
        />
      </Rows>
    </>
  );
}

/** A search to try out, as a link to its results. */
function Example({ query }: { query: string }) {
  return (
    <Link
      href={`/search?${new URLSearchParams({ q: query })}`}
      prefetch={false}
      className="inline-link whitespace-nowrap"
    >
      {query}
    </Link>
  );
}

const answers = [
  "tools",
  "calculator",
  "unitConverter",
  "timeZone",
  "hashSearch",
  "selfInfo",
  "torCheck",
] as const;

export function AnswersSection(props: SettingsProps) {
  const t = useTranslations("Settings");

  return (
    <>
      <Rows>
        {answers.map((answer) => (
          <SwitchRow
            key={answer}
            {...props}
            messageKey={`answers.${answer}`}
            setting={answer}
            description={
              <>
                {t(`answers.${answer}Description`)}{" "}
                {props.settings[answer] ? (
                  <Example query={t(`answers.${answer}Example`)} />
                ) : null}
              </>
            }
          />
        ))}
      </Rows>
      <p className="mt-3 text-[13px] leading-5 text-muted-foreground">
        {t.rich("answers.always", {
          statistics: () => <Example query="avg 3 5 10" />,
          random: () => <Example query="random uuid" />,
        })}
      </p>
    </>
  );
}

export function PrivacySection(props: SettingsProps) {
  return (
    <Rows>
      <SwitchRow
        {...props}
        messageKey="privacy.trackerCleaner"
        setting="trackerCleaner"
      />
      <SwitchRow
        {...props}
        messageKey="privacy.queryInTitle"
        setting="queryInTitle"
      />
      <SwitchRow
        {...props}
        messageKey="privacy.storeDefaults"
        setting="storeDefaultsLocally"
      />
    </Rows>
  );
}
