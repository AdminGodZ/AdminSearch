"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AnswerBlocks,
  type AnswerLinks,
  AnswerLinksContext,
  SourceList,
} from "@/features/search/components/ai-answer-blocks";
import { estimateLines, isFinalAnswer } from "@/features/search/lib/ai-answer";
import type { AiAnswer } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** Height of the text before it is opened up. */
const COLLAPSED_HEIGHT = 216;
/** An answer that is only a little longer is shown as a whole. */
const TOLERANCE = 48;
const LINES = Math.floor((COLLAPSED_HEIGHT + TOLERANCE) / 25);
const PLACEHOLDER = ["w-full", "w-11/12", "w-4/5", "w-full", "w-5/6", "w-2/3"];

export type AnswerTextOptions = Omit<AnswerLinks, "sources" | "copyCodeLabel">;

/** Lines that stand for a text until it is there. */
export function AnswerPlaceholder({ lines }: { lines?: number }) {
  return (
    <div aria-hidden="true" className="space-y-3.5 pt-2">
      {PLACEHOLDER.slice(0, lines).map((width, index) => (
        <Skeleton
          // biome-ignore lint/suspicious/noArrayIndexKey: The placeholders never change.
          key={index}
          className={cn("h-3 animate-pulse bg-accent", width)}
          style={{ animationDelay: `${index * 120}ms` }}
        />
      ))}
    </div>
  );
}

/** The text of an answer and its sources, folded where it gets long. */
export function AnswerText({
  answer,
  children,
  className,
  faviconResolver,
  footerClassName,
  keepsHeight = false,
  openInNewTab,
  showFavicons,
}: AnswerTextOptions & {
  answer: AiAnswer;
  /** Stands next to the button that opens the text up. */
  children: ReactNode;
  className?: string;
  footerClassName?: string;
  /**
   * Whether the full height is taken from the start while the answer is being
   * written, so that what follows stays where it is.
   */
  keepsHeight?: boolean;
}) {
  const t = useTranslations("Search");
  const id = useId();
  const { blocks, sources } = answer;
  const isWriting = !isFinalAnswer(answer);
  const contentRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  // An estimate, until the browser has laid the text out.
  const [height, setHeight] = useState<number>();
  const isLong =
    height === undefined
      ? estimateLines(blocks) + sources.length > LINES
      : height > COLLAPSED_HEIGHT + TOLERANCE;
  const isCollapsed = isLong && !isOpen;

  // The observer below reports a new height only after the browser has shown
  // it. A long answer that arrives as a whole would open up for that moment.
  useLayoutEffect(() => {
    if (contentRef.current) setHeight(contentRef.current.offsetHeight);
  });

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const observer = new ResizeObserver(() => setHeight(content.offsetHeight));
    // Browsers scroll what is cut off into view when the keyboard or a search
    // in the page gets there.
    const open = () => setIsOpen(true);
    const frame = content.parentElement;
    observer.observe(content);
    frame?.addEventListener("scroll", open);
    return () => {
      observer.disconnect();
      frame?.removeEventListener("scroll", open);
    };
  }, []);

  const links = useMemo<AnswerLinks>(
    () => ({
      sources,
      faviconResolver,
      openInNewTab,
      showFavicons,
      copyCodeLabel: t("copyCode"),
    }),
    [faviconResolver, openInNewTab, showFavicons, sources, t],
  );

  return (
    <AnswerLinksContext value={links}>
      <div
        id={`${id}-text`}
        className={cn(
          "overflow-hidden transition-[max-height,min-height] duration-300 ease-out",
          isCollapsed &&
            "[mask-image:linear-gradient(to_bottom,black_calc(100%-4.5rem),transparent)]",
          className,
        )}
        style={{
          minHeight: keepsHeight && isWriting ? COLLAPSED_HEIGHT : 0,
          maxHeight:
            isCollapsed || (isWriting && !isOpen)
              ? COLLAPSED_HEIGHT
              : isLong
                ? height
                : undefined,
        }}
      >
        <div
          ref={contentRef}
          className="space-y-3 pb-1 text-[15px] leading-[1.65] wrap-break-word text-body"
        >
          {blocks.length ? (
            <AnswerBlocks blocks={blocks} />
          ) : (
            <AnswerPlaceholder lines={keepsHeight ? undefined : 3} />
          )}
          {sources.length && !isWriting ? (
            <div className="space-y-1.5 pt-2">
              <h3 className="text-[13px] leading-5 text-muted-foreground">
                {t("aiAnswerSources")}
              </h3>
              <SourceList />
            </div>
          ) : null}
        </div>
      </div>

      <footer
        className={cn(
          "flex min-h-13 items-center justify-between gap-4 py-1.5 text-xs leading-4 text-muted-foreground",
          footerClassName,
        )}
      >
        {isLong ? (
          <Button
            type="button"
            variant="ghost"
            className="gap-1.5 px-3 text-foreground"
            aria-expanded={isOpen}
            aria-controls={`${id}-text`}
            onClick={() => setIsOpen(!isOpen)}
          >
            {t(isOpen ? "showLess" : "showMore")}
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "size-4 text-muted-foreground transition-transform duration-200",
                isOpen && "rotate-180",
              )}
              strokeWidth={1.75}
            />
          </Button>
        ) : null}
        {children}
      </footer>
    </AnswerLinksContext>
  );
}

/** Says how far the answer is, or that it can be wrong. */
export function AnswerNote({
  answer,
  className,
}: {
  answer: AiAnswer;
  className?: string;
}) {
  const t = useTranslations("Search");

  return (
    <p
      role="status"
      className={cn("ml-auto pl-3 text-right text-pretty", className)}
    >
      {t(
        !isFinalAnswer(answer)
          ? "aiAnswerWriting"
          : answer.state === "incomplete"
            ? "aiAnswerIncomplete"
            : "aiAnswerNote",
      )}
    </p>
  );
}
