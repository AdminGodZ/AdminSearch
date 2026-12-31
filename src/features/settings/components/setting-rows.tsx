"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useId, useState } from "react";

import { Segmented } from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  MAX_PLACE_LENGTH,
  normalizePlace,
  type SettingsState,
} from "@/features/settings/lib/preferences";
import { cn } from "@/lib/utils";

type KeysOf<Value> = {
  [K in keyof SettingsState]: SettingsState[K] extends Value ? K : never;
}[keyof SettingsState];

export type SettingsProps = {
  settings: SettingsState;
  save: (changes: Partial<SettingsState>) => void;
};

type Option = { label: string; value: string };

/** What a setting is called, in front of the control on the same line. */
function SettingRow({
  children,
  description,
  htmlFor,
  id,
  label,
  stacked = false,
}: {
  children: ReactNode;
  description?: ReactNode;
  /** The control that a click anywhere on the row is for. */
  htmlFor?: string;
  id: string;
  label: string;
  /** Wide controls go below the text on phones. */
  stacked?: boolean;
}) {
  const Row = htmlFor ? "label" : "div";

  return (
    <Row
      htmlFor={htmlFor}
      className={cn(
        "flex min-h-16 justify-between gap-x-8 gap-y-2.5 py-3",
        stacked ? "flex-col sm:flex-row sm:items-center" : "items-center",
        htmlFor && "cursor-pointer",
      )}
    >
      <span className="min-w-0">
        <span className="block text-[15px] leading-6 font-medium">{label}</span>
        {description ? (
          <span
            id={`${id}-text`}
            className="block max-w-[460px] text-pretty text-[13px] leading-5 text-muted-foreground"
          >
            {description}
          </span>
        ) : null}
      </span>
      {children}
    </Row>
  );
}

/** The texts of a setting. Not every one needs more than its name. */
function useSettingTexts(messageKey: string) {
  const t = useTranslations("Settings");
  const descriptionKey = `${messageKey}Description`;

  return {
    label: t(`${messageKey}Label`),
    description: t.has(descriptionKey) ? t(descriptionKey) : undefined,
  };
}

type ChoiceProps = {
  messageKey: string;
  onChange: (value: string) => void;
  options: Option[];
  value: string;
};

/** Few and short options, all visible and one tap away. */
export function SegmentedRow({ messageKey, onChange, ...choice }: ChoiceProps) {
  const texts = useSettingTexts(messageKey);

  return (
    <SettingRow {...texts} id={useId()} stacked>
      <Segmented
        {...choice}
        label={texts.label}
        onValueChange={onChange}
        className="shrink-0 bg-transparent p-0"
      />
    </SettingRow>
  );
}

export function SelectRow({
  messageKey,
  onChange,
  options,
  value,
}: ChoiceProps) {
  const id = useId();
  const texts = useSettingTexts(messageKey);

  return (
    <SettingRow {...texts} id={id}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger
          aria-label={texts.label}
          aria-describedby={texts.description && `${id}-text`}
          // The arrow ends where the switches above and below it do.
          className="-mr-2 h-9 shrink-0 bg-transparent pr-2 pl-3.5 hover:bg-hover data-[state=open]:bg-hover"
        />
        <SelectContent align="end">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  );
}

export function SwitchRow({
  description,
  messageKey,
  save,
  setting,
  settings,
}: SettingsProps & {
  /** In place of the usual text. */
  description?: ReactNode;
  messageKey: string;
  setting: KeysOf<boolean>;
}) {
  const id = useId();
  const texts = useSettingTexts(messageKey);
  const text = description ?? texts.description;

  return (
    <SettingRow id={id} htmlFor={id} label={texts.label} description={text}>
      <Switch
        id={id}
        aria-label={texts.label}
        aria-describedby={text ? `${id}-text` : undefined}
        checked={settings[setting]}
        onCheckedChange={(checked) => save({ [setting]: checked })}
      />
    </SettingRow>
  );
}

export function PlaceRow({ save, settings }: SettingsProps) {
  const t = useTranslations("Common");
  const id = useId();
  const [draft, setDraft] = useState(settings.place);

  return (
    <SettingRow
      id={id}
      htmlFor={id}
      stacked
      label={t("place.label")}
      description={t("place.description")}
    >
      <input
        id={id}
        type="text"
        aria-label={t("place.label")}
        aria-describedby={`${id}-text`}
        autoComplete="off"
        spellCheck={false}
        maxLength={MAX_PLACE_LENGTH}
        placeholder={t("place.example")}
        // What is typed may end in a space that is not stored.
        value={
          normalizePlace(draft) === settings.place ? draft : settings.place
        }
        onChange={(event) => {
          setDraft(event.target.value);
          save({ place: event.target.value });
        }}
        className="h-10 w-full shrink-0 rounded-full bg-field px-4 text-base outline-hidden transition-colors placeholder:text-muted-foreground hover:bg-field-hover focus:bg-focus sm:w-52 sm:text-sm"
      />
    </SettingRow>
  );
}
