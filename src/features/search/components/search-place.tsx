"use client";

import { MapPin } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { SearchArea } from "@/features/search/types";
import {
  MAX_PLACE_LENGTH,
  normalizePlace,
} from "@/features/settings/lib/preferences";
import { updateStoredSettings } from "@/features/settings/lib/preferences-client";

type PlaceFormProps = {
  /** The place that is set, if any. */
  place: string;
  /** Set when the search engine made nothing of it. */
  isUnknown: boolean;
  onClose: () => void;
};

function PlaceForm({ isUnknown, onClose, place }: PlaceFormProps) {
  const t = useTranslations("Search");
  const common = useTranslations("Common");
  const [hasFailed, setHasFailed] = useState(false);
  const id = useId();

  // Another place is another search, so the page loads its results anew.
  const save = (next: string) => {
    if (updateStoredSettings({ place: next })) onClose();
    else setHasFailed(true);
  };

  return (
    <form
      className="appear rounded-3xl bg-muted p-5 text-foreground md:-mx-5"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = new FormData(event.currentTarget).get("place");
        save(normalizePlace(typed));
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <label htmlFor={id} className="text-[15px] leading-6 font-medium">
        {common("place.label")}
      </label>
      <p
        id={`${id}-text`}
        className="text-pretty text-[13px] leading-5 text-muted-foreground"
      >
        {isUnknown ? t("placeUnknown", { place }) : common("place.description")}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input
          id={id}
          name="place"
          type="text"
          // biome-ignore lint/a11y/noAutofocus: The visitor has just asked for this field.
          autoFocus
          autoComplete="off"
          spellCheck={false}
          maxLength={MAX_PLACE_LENGTH}
          defaultValue={place}
          placeholder={common("place.example")}
          aria-describedby={`${id}-text`}
          onFocus={(event) => event.currentTarget.select()}
          className="h-10 min-w-0 basis-full rounded-full bg-raised px-4 text-base sm:flex-1 sm:text-[15px] outline-hidden transition-colors placeholder:text-muted-foreground focus:bg-focus"
        />
        <Button type="submit" variant="solid">
          {t("placeSave")}
        </Button>
        {place ? (
          <Button type="button" variant="ghost" onClick={() => save("")}>
            {t("placeRemove")}
          </Button>
        ) : null}
      </div>
      {hasFailed ? (
        <p role="alert" className="mt-3 text-[13px] leading-5 text-destructive">
          {t("placeNotSaved")}
        </p>
      ) : null}
    </form>
  );
}

/**
 * Follows the number of results. It is only there when the results depend on
 * where somebody is: it names the place, or asks for it.
 */
export function SearchPlace({
  area,
  children,
  place,
}: {
  area?: SearchArea;
  children: ReactNode;
  place: string;
}) {
  const t = useTranslations("Search");
  const [isOpen, setIsOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  if (!area && !children) return null;

  return (
    <div className="space-y-3 text-[13px] leading-5 text-muted-foreground">
      <div className="flex flex-wrap gap-x-3">
        {children}
        {area ? (
          <button
            ref={buttonRef}
            type="button"
            aria-expanded={isOpen}
            aria-label={
              area.name ? t("placeChange", { place: area.name }) : undefined
            }
            onClick={() => setIsOpen(!isOpen)}
            className="-mx-1.5 -my-1 flex min-w-0 cursor-pointer items-center gap-1 rounded-full px-1.5 py-1 text-left transition-colors hover:bg-hover hover:text-foreground"
          >
            <MapPin
              aria-hidden="true"
              className="size-3.5 shrink-0"
              strokeWidth={2}
            />
            <span className="truncate">{area.name ?? t("placeSet")}</span>
          </button>
        ) : null}
      </div>
      {area && isOpen ? (
        <PlaceForm
          place={place}
          isUnknown={!area.name && place !== ""}
          onClose={() => {
            setIsOpen(false);
            buttonRef.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
