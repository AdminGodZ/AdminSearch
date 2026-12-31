"use client";

import { ArrowUpLeft, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

import { cn } from "@/lib/utils";

const SUGGESTIONS_VIEWPORT_GUTTER_PX = 12;

type SearchSuggestionsProps = {
  highlightedIndex: number;
  id: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onHighlight: (index: number) => void;
  onRefine: (suggestion: string) => void;
  onSelect: (suggestion: string) => void;
  query: string;
  suggestions: string[];
};

/** What the suggestion adds to the typed text stands out. */
function SuggestionText({ query, text }: { query: string; text: string }) {
  const typed = query.trimStart();

  if (!typed || !text.toLowerCase().startsWith(typed.toLowerCase())) {
    return <span className="font-medium">{text}</span>;
  }

  return (
    <>
      <span className="text-body">{text.slice(0, typed.length)}</span>
      <span className="font-medium">{text.slice(typed.length)}</span>
    </>
  );
}

export function SearchSuggestions({
  highlightedIndex,
  id,
  inputRef,
  onHighlight,
  onRefine,
  onSelect,
  query,
  suggestions,
}: SearchSuggestionsProps) {
  const t = useTranslations("SearchInput");
  const panelRef = useRef<HTMLDivElement>(null);
  const suggestionRefs = useRef<Array<HTMLDivElement | null>>([]);

  useLayoutEffect(() => {
    const visualViewport = window.visualViewport;
    const updateAvailableHeight = () => {
      const input = inputRef.current;
      const panel = panelRef.current;

      if (!input || !panel) {
        return;
      }

      const viewportBottom = visualViewport
        ? visualViewport.offsetTop + visualViewport.height
        : window.innerHeight;
      const availableHeight = Math.max(
        0,
        Math.floor(
          viewportBottom -
            input.getBoundingClientRect().bottom -
            SUGGESTIONS_VIEWPORT_GUTTER_PX,
        ),
      );

      panel.style.setProperty(
        "--suggestions-available-height",
        `${availableHeight}px`,
      );
    };

    updateAvailableHeight();
    window.addEventListener("resize", updateAvailableHeight);
    window.addEventListener("scroll", updateAvailableHeight, {
      capture: true,
      passive: true,
    });
    visualViewport?.addEventListener("resize", updateAvailableHeight);
    visualViewport?.addEventListener("scroll", updateAvailableHeight, {
      passive: true,
    });

    return () => {
      window.removeEventListener("resize", updateAvailableHeight);
      window.removeEventListener("scroll", updateAvailableHeight, true);
      visualViewport?.removeEventListener("resize", updateAvailableHeight);
      visualViewport?.removeEventListener("scroll", updateAvailableHeight);
    };
  }, [inputRef]);

  // Scrolling the committed option is DOM synchronization, not derived state.
  // react-doctor-disable-next-line no-effect-chain
  useEffect(() => {
    if (highlightedIndex < 0) {
      return;
    }

    suggestionRefs.current[highlightedIndex]?.scrollIntoView({
      block: "nearest",
    });
  }, [highlightedIndex]);

  return (
    <div
      ref={panelRef}
      className="flex max-h-[var(--suggestions-available-height,24rem)] flex-col"
    >
      <div
        id={id}
        role="listbox"
        aria-label={t("suggestions")}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
        onMouseLeave={() => onHighlight(-1)}
      >
        {suggestions.map((suggestion, index) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: The focus stays in the field, which handles the keys.
          <div
            key={suggestion}
            ref={(element) => {
              suggestionRefs.current[index] = element;
            }}
            id={`${id}-item-${index}`}
            role="option"
            aria-selected={highlightedIndex === index}
            tabIndex={-1}
            className={cn(
              "flex h-11 cursor-pointer items-center gap-3 rounded-full pr-1 pl-4 text-[15px] md:h-10",
              highlightedIndex === index && "bg-hover",
            )}
            // Not mouseenter: that also fires when the list opens or scrolls
            // under a resting pointer, and Enter would pick that suggestion.
            onMouseMove={() => onHighlight(index)}
            // A finger only moves the mouse when it is lifted again. Until
            // then, no late answer may put another row under it.
            onPointerDown={() => onHighlight(index)}
            onPointerCancel={() => onHighlight(-1)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(suggestion)}
          >
            <Search
              className="size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
            />
            <span className="min-w-0 flex-1 truncate whitespace-pre">
              <SuggestionText query={query} text={suggestion} />
            </span>
            {/* Only for touch. With a keyboard, the arrow keys do the same. */}
            <span
              aria-hidden="true"
              className="hidden size-11 shrink-0 items-center justify-center text-muted-foreground pointer-coarse:flex"
              onClick={(event) => {
                event.stopPropagation();
                onRefine(suggestion);
              }}
            >
              <ArrowUpLeft className="size-4.5" strokeWidth={1.75} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
