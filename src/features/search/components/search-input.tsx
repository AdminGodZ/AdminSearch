"use client";

import { Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { DashRing } from "@/components/loading-ui/dash-ring";
import { Input } from "@/components/ui/input";
import { SearchSuggestions } from "@/features/search/components/search-suggestions";
import { useAutocomplete } from "@/features/search/components/use-autocomplete";
import { normalizeAutocompleteQuery } from "@/features/search/lib/autocomplete-client";
import { SEARCH_QUERY_MAX_LENGTH } from "@/features/search/lib/limits";
import { cn } from "@/lib/utils";

type SearchInputProps = {
  autocompleteScope: string | null;
  defaultValue: string;
  placeholder: string;
  size?: "hero" | "compact";
  pending?: boolean;
};

const inputSizeClasses = {
  hero: "h-[55px] text-[18px] sm:text-[19px]",
  compact: "h-[52px] text-[16px]",
} as const;

export function SearchInput({
  autocompleteScope,
  defaultValue,
  placeholder,
  size = "compact",
  pending = false,
}: SearchInputProps) {
  const t = useTranslations("SearchInput");
  const inputId = useId();
  const suggestionsId = `${inputId}-suggestions`;
  const formRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(defaultValue);
  const [shownDefault, setShownDefault] = useState(defaultValue);
  // The scope of the last edit, null if the user only turned to the field, and
  // undefined while the text is a search that was already sent. A focus event or provider change must never forward text
  // entered while suggestions were off, or text meant for a different provider.
  const [editedWith, setEditedWith] = useState<string | null>();
  const [isFocused, setIsFocused] = useState(false);
  const isEdited = editedWith !== undefined;
  const canSuggest = editedWith === autocompleteScope;
  const wasPendingRef = useRef(false);
  const {
    clearSuggestions,
    closeSuggestions,
    highlightedIndex,
    highlightSuggestion,
    isOpen,
    moveHighlight,
    suggestions,
  } = useAutocomplete({
    scope: autocompleteScope,
    enabled: isFocused && !pending && canSuggest,
    query: value,
  });

  if (defaultValue !== shownDefault) {
    setShownDefault(defaultValue);
    setValue(defaultValue);
    setEditedWith(undefined);
  }

  useEffect(() => {
    const input = inputRef.current;

    if (!input) {
      return;
    }

    // The server-rendered input can be focused and filled before hydration.
    setValue(input.value);
    setIsFocused(document.activeElement === input);

    const handleSubmit = () => setEditedWith(undefined);
    input.form?.addEventListener("submit", handleSubmit);
    return () => input.form?.removeEventListener("submit", handleSubmit);
  }, []);

  useEffect(() => {
    // Once the results are here, keys should scroll them and an on-screen
    // keyboard should close, unless the next query is already being typed.
    if (wasPendingRef.current && !pending && !isEdited) {
      inputRef.current?.blur();
    }

    wasPendingRef.current = pending;
  }, [pending, isEdited]);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (!formRef.current?.contains(event.target as Node)) {
        closeSuggestions();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [closeSuggestions]);

  const applySuggestion = useCallback(
    (suggestion: string) => {
      setValue(suggestion);
      setEditedWith(undefined);
      clearSuggestions();

      if (inputRef.current) {
        inputRef.current.value = suggestion;
        inputRef.current.blur();
        window.requestAnimationFrame(() => {
          inputRef.current?.form?.requestSubmit();
        });
      }
    },
    [clearSuggestions],
  );

  /** Somebody who enters the field during a search is about to type. */
  function keepFocusAfterSearch() {
    if (pending) {
      setEditedWith((scope) => (scope === undefined ? null : scope));
    }
  }

  const showValueActions = value.length > 0;
  const hasSuggestions = canSuggest && suggestions.length > 0;
  const isSuggestionsOpen = isOpen && hasSuggestions;

  return (
    <div ref={formRef} className="relative w-full">
      <label htmlFor={inputId} className="sr-only">
        {t("label")}
      </label>
      {pending ? (
        <DashRing className="pointer-events-none absolute top-1/2 left-4 z-10 size-5 -translate-y-1/2 text-muted-foreground dark:text-white" />
      ) : (
        <Search className="pointer-events-none absolute top-1/2 left-4 z-10 size-5 -translate-y-1/2 text-muted-foreground dark:text-white" />
      )}
      <Input
        ref={inputRef}
        id={inputId}
        name="q"
        type="text"
        value={value}
        onChange={(event) => {
          const nextValue = event.target.value;
          setValue(nextValue);
          setEditedWith(autocompleteScope);

          // Extra spaces do not change the query, so nothing would load the
          // suggestions for it again.
          if (
            !canSuggest ||
            normalizeAutocompleteQuery(nextValue) !==
              normalizeAutocompleteQuery(value)
          ) {
            clearSuggestions();
          }
        }}
        onFocus={() => {
          keepFocusAfterSearch();
          setIsFocused(true);
        }}
        onPointerDown={(event) => {
          keepFocusAfterSearch();
          const input = event.currentTarget;

          if (event.button !== 0 || value.length === 0) {
            return;
          }

          const paddingLeft = Number.parseFloat(
            window.getComputedStyle(input).paddingLeft,
          );
          const textStartX = input.getBoundingClientRect().left + paddingLeft;

          if (event.clientX > textStartX) {
            return;
          }

          event.preventDefault();
          input.focus({ preventScroll: true });

          const moveCaretToEnd = () => {
            const end = input.value.length;
            input.setSelectionRange(end, end);
          };

          moveCaretToEnd();
          window.requestAnimationFrame(moveCaretToEnd);
        }}
        onBlur={() => {
          setIsFocused(false);
          clearSuggestions();
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return;
          }

          if (event.key === "Escape") {
            if (hasSuggestions) {
              closeSuggestions();
            } else {
              // Suggestions still on their way must not open afterwards.
              setEditedWith(undefined);
            }
            return;
          }

          if (!hasSuggestions) {
            return;
          }

          if (event.key === "ArrowDown") {
            event.preventDefault();
            moveHighlight("next");
            return;
          }

          if (event.key === "ArrowUp") {
            event.preventDefault();
            moveHighlight("previous");
            return;
          }

          if (event.key === "Enter" && highlightedIndex >= 0) {
            event.preventDefault();
            applySuggestion(suggestions[highlightedIndex]);
          }
        }}
        placeholder={placeholder}
        maxLength={SEARCH_QUERY_MAX_LENGTH}
        className={cn(
          "rounded-full border-transparent bg-[var(--control-bg)] pr-12 pl-12 text-foreground shadow-none [transition-property:border-color,box-shadow,color,background-color] focus-visible:border-transparent focus-visible:ring-0 dark:text-white dark:placeholder:text-white/60",
          inputSizeClasses[size],
          isSuggestionsOpen
            ? "rounded-b-none rounded-t-[1.75rem] border-b border-b-[var(--surface-separator)] [background-image:linear-gradient(var(--control-active),var(--control-active))]"
            : "active:bg-[var(--control-hover)] focus:bg-[var(--control-active)] focus-visible:bg-[var(--control-active)]",
        )}
        autoComplete="off"
        spellCheck={false}
        role={autocompleteScope ? "combobox" : undefined}
        aria-autocomplete={autocompleteScope ? "list" : "none"}
        aria-expanded={autocompleteScope ? isSuggestionsOpen : undefined}
        aria-controls={isSuggestionsOpen ? suggestionsId : undefined}
        aria-activedescendant={
          isSuggestionsOpen && highlightedIndex >= 0
            ? `${suggestionsId}-item-${highlightedIndex}`
            : undefined
        }
      />
      {showValueActions ? (
        <>
          <span className="pointer-events-none absolute top-1/2 right-[55px] z-10 h-8 w-px -translate-y-1/2 bg-black/8 dark:bg-white/10" />
          <button
            type="button"
            onClick={() => {
              setValue("");
              setEditedWith(autocompleteScope);
              clearSuggestions();
              inputRef.current?.focus();
            }}
            className="absolute top-1/2 right-3 z-10 inline-flex size-9 cursor-pointer items-center justify-center -translate-y-1/2 rounded-full text-muted-foreground transition-colors hover:bg-black/6 hover:text-foreground dark:text-white dark:hover:bg-white/8"
            aria-label={t("clear")}
          >
            <X className="size-5" />
          </button>
        </>
      ) : null}

      {isSuggestionsOpen ? (
        <SearchSuggestions
          highlightedIndex={highlightedIndex}
          id={suggestionsId}
          inputRef={inputRef}
          onHighlight={highlightSuggestion}
          onSelect={applySuggestion}
          suggestions={suggestions}
        />
      ) : null}
    </div>
  );
}
