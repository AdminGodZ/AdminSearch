"use client";

import { Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  ViewTransition,
} from "react";

import { SearchSuggestions } from "@/features/search/components/search-suggestions";
import { useAutocomplete } from "@/features/search/components/use-autocomplete";
import { normalizeAutocompleteQuery } from "@/features/search/lib/autocomplete-client";
import { SEARCH_QUERY_MAX_LENGTH } from "@/features/search/lib/limits";
import { isPageShortcut } from "@/features/search/lib/shortcuts";
import { cn } from "@/lib/utils";

type SearchInputProps = {
  autocompleteScope: string | null;
  defaultValue: string;
  placeholder: string;
  size?: "hero" | "compact";
  /** Ready to type at once, unless that would open an on-screen keyboard. */
  focusOnLoad?: boolean;
  /** Shown in the field: a search is running. */
  isBusy?: boolean;
  pending?: boolean;
};

const sizeClasses = {
  hero: {
    box: "rounded-hero",
    height: "h-16",
    input: "pr-30 pl-6 text-[17px]",
    actions: "right-2",
    button: "size-12",
  },
  // The text starts on the same line as the tabs and results below it.
  compact: {
    box: "rounded-field",
    height: "h-12",
    input: "pr-22 pl-5 text-base",
    actions: "right-1.5",
    button: "size-9",
  },
} as const;

const actionClassName =
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full transition-[background-color,color,scale] duration-150 ease-out active:scale-[0.92]";

/**
 * "/" jumps to the search field from anywhere outside of a text field. With
 * `anyLetter`, so does what is typed, and it lands in the field.
 */
function useTypingShortcut(focusInput: () => void, anyLetter: boolean) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!isPageShortcut(event)) {
        return;
      }

      if (event.key === "/") {
        event.preventDefault();
        focusInput();
      } else if (anyLetter && /^[\p{L}\p{N}]$/u.test(event.key)) {
        focusInput();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [focusInput, anyLetter]);
}

export function SearchInput({
  autocompleteScope,
  defaultValue,
  placeholder,
  size = "compact",
  focusOnLoad = false,
  isBusy = false,
  pending = false,
}: SearchInputProps) {
  const t = useTranslations("SearchInput");
  const inputId = useId();
  const suggestionsId = `${inputId}-suggestions`;
  const fieldRef = useRef<HTMLDivElement>(null);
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
    isPreviewing,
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

    const handleSubmit = () => {
      // The text can be a suggestion that was only shown until now.
      setValue(input.value);
      setEditedWith(undefined);
    };
    input.form?.addEventListener("submit", handleSubmit);
    return () => input.form?.removeEventListener("submit", handleSubmit);
  }, []);

  useEffect(() => {
    if (focusOnLoad && window.matchMedia("(pointer: fine)").matches) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [focusOnLoad]);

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
      if (!fieldRef.current?.contains(event.target as Node)) {
        closeSuggestions();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [closeSuggestions]);

  const focusAtEnd = useCallback(() => {
    const input = inputRef.current;

    if (!input) {
      return;
    }

    input.focus({ preventScroll: true });
    const moveCaretToEnd = () => {
      const end = input.value.length;
      input.setSelectionRange(end, end);
    };

    moveCaretToEnd();
    window.requestAnimationFrame(moveCaretToEnd);
  }, []);
  useTypingShortcut(focusAtEnd, focusOnLoad);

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

  /** Puts a suggestion into the field to be typed on. */
  const refineSuggestion = useCallback(
    (suggestion: string) => {
      setValue(`${suggestion} `);
      setEditedWith(autocompleteScope);
      clearSuggestions();
      focusAtEnd();
    },
    [autocompleteScope, clearSuggestions, focusAtEnd],
  );

  /** Somebody who enters the field during a search is about to type. */
  function keepFocusAfterSearch() {
    if (pending) {
      setEditedWith((scope) => (scope === undefined ? null : scope));
    }
  }

  const hasSuggestions = canSuggest && suggestions.length > 0;
  const isSuggestionsOpen = isOpen && hasSuggestions;
  const shownValue =
    isSuggestionsOpen && isPreviewing ? suggestions[highlightedIndex] : value;
  // The button turns solid once pressing it would search for something new. On
  // the home page it always is: there is nothing else to do.
  const isReady =
    size === "hero" ||
    (shownValue.trim() !== "" && shownValue.trim() !== defaultValue.trim());
  const classes = sizeClasses[size];

  return (
    <ViewTransition name="search-field" share="travel" default="none">
      <div ref={fieldRef} className="group/field relative w-full">
        <label htmlFor={inputId} className="sr-only">
          {t("label")}
        </label>

        {/* The field and its suggestions are one surface that grows. */}
        <div
          className={cn(
            "absolute inset-x-0 top-0 min-h-full bg-field transition-[background-color,box-shadow] duration-150",
            classes.box,
            isSuggestionsOpen
              ? "z-10 shadow-pop"
              : "group-hover/field:bg-field-hover",
          )}
        >
          {isSuggestionsOpen ? (
            <>
              <div className={classes.height} />
              <SearchSuggestions
                highlightedIndex={highlightedIndex}
                id={suggestionsId}
                inputRef={inputRef}
                onHighlight={highlightSuggestion}
                onRefine={refineSuggestion}
                onSelect={applySuggestion}
                query={value}
                suggestions={suggestions}
              />
            </>
          ) : (
            <span className="sweep" data-busy={isBusy ? "" : undefined} />
          )}
        </div>

        {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: The combobox attributes are only set together with the role. */}
        <input
          ref={inputRef}
          id={inputId}
          name="q"
          type="text"
          value={shownValue}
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

            if (event.button !== 0 || shownValue.length === 0) {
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
            focusAtEnd();
          }}
          onBlur={(event) => {
            // Not the rendered value: choosing a suggestion writes it into the
            // field right before leaving it.
            setValue(event.currentTarget.value);
            setIsFocused(false);
            clearSuggestions();
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }

            if (event.key === "Escape") {
              if (hasSuggestions && isOpen) {
                closeSuggestions();
              } else {
                // Suggestions still on their way must not open afterwards.
                setEditedWith(undefined);
                event.currentTarget.blur();
              }
              return;
            }

            // With a modifier, the arrow keys select text or move the caret.
            if (
              !hasSuggestions ||
              event.shiftKey ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey
            ) {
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
            "relative z-10 block w-full bg-transparent text-foreground outline-none placeholder:text-muted-foreground",
            classes.height,
            classes.input,
          )}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          enterKeyHint="search"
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
          aria-keyshortcuts="/"
        />

        <div
          className={cn(
            "absolute top-0 z-10 flex items-center gap-1",
            classes.height,
            classes.actions,
          )}
        >
          {/* With a mouse, only shown once it could be used. */}
          {shownValue ? (
            <button
              type="button"
              onClick={() => {
                setValue("");
                setEditedWith(autocompleteScope);
                clearSuggestions();
                inputRef.current?.focus();
              }}
              className={cn(
                actionClassName,
                classes.button,
                "text-muted-foreground group-focus-within/field:inline-flex group-hover/field:inline-flex hover:bg-hover hover:text-foreground pointer-fine:hidden",
              )}
              aria-label={t("clear")}
            >
              <X className="size-5" strokeWidth={1.75} />
            </button>
          ) : null}
          <button
            type="submit"
            // Leaving the field would close the suggestions before the click.
            onMouseDown={(event) => event.preventDefault()}
            className={cn(
              actionClassName,
              classes.button,
              isReady
                ? "bg-brand text-brand-foreground [--focus-fill:var(--primary)] hover:bg-brand/88"
                : "text-muted-foreground hover:bg-hover hover:text-foreground",
            )}
            aria-label={t("submit")}
          >
            <Search
              className={size === "hero" ? "size-5" : "size-[18px]"}
              strokeWidth={2}
            />
          </button>
        </div>
      </div>
    </ViewTransition>
  );
}
