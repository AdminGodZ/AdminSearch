"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import {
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
import { CopyButton } from "@/features/search/components/copy-button";
import {
  type AiAnswerHandlers,
  useAiAnswer,
} from "@/features/search/components/use-ai-answer";
import {
  answerToText,
  estimateLines,
  isFinalAnswer,
} from "@/features/search/lib/ai-answer";
import type { AiAnswer } from "@/features/search/types";
import { cn } from "@/lib/utils";

/**
 * Height of the text before it is opened up. It is taken from the start while
 * the answer is being written, so that the results below stay where they are.
 */
const COLLAPSED_HEIGHT = 216;
/** An answer that is only a little longer is shown as a whole. */
const TOLERANCE = 48;
const LINES = Math.floor((COLLAPSED_HEIGHT + TOLERANCE) / 25);
const CLOSE_MS = 200;

type AiAnswerPanelProps = AiAnswerHandlers &
  Omit<AnswerLinks, "sources" | "copyCodeLabel"> & {
    answer: AiAnswer;
  };

/** What Google's AI writes about the search, above the results. */
export function AiAnswerPanel({
  answer: initial,
  faviconResolver,
  onEnd,
  onExtras,
  openInNewTab,
  showFavicons,
}: AiAnswerPanelProps) {
  const t = useTranslations("Search");
  const id = useId();
  const answer = useAiAnswer(initial, { onEnd, onExtras });
  const { blocks, sources, state } = answer;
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
  const [isGone, setIsGone] = useState(state === "none");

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

  useEffect(() => {
    if (state !== "none") return;
    const timeoutId = window.setTimeout(() => setIsGone(true), CLOSE_MS);
    return () => window.clearTimeout(timeoutId);
  }, [state]);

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

  if (isGone) return null;

  return (
    <AnswerLinksContext value={links}>
      <section
        aria-labelledby={`${id}-title`}
        aria-busy={isWriting}
        className={cn(
          "grid transition-[grid-template-rows,margin,opacity] duration-200 ease-out md:-mx-5",
          state === "none"
            ? "mb-0 grid-rows-[0fr] opacity-0"
            : "grid-rows-[1fr] opacity-100",
        )}
      >
        <div className="min-h-0 overflow-hidden rounded-3xl bg-muted">
          <header className="flex h-12 items-center justify-between gap-3 pr-2 pl-5 text-[13px]">
            <h2 id={`${id}-title`} className="min-w-0 truncate">
              <span className="font-medium">{t("aiAnswer")}</span>{" "}
              <span className="text-muted-foreground">{t("aiAnswerBy")}</span>
            </h2>
            {blocks.length && !isWriting ? (
              <CopyButton
                label={t("copyAnswer")}
                text={answerToText(blocks)}
                className="size-9"
              />
            ) : null}
          </header>

          <div
            id={`${id}-text`}
            className={cn(
              "overflow-hidden px-5 transition-[max-height,min-height] duration-300 ease-out",
              isCollapsed &&
                "[mask-image:linear-gradient(to_bottom,black_calc(100%-4.5rem),transparent)]",
            )}
            style={{
              minHeight: isWriting ? COLLAPSED_HEIGHT : 0,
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
                <AnswerPlaceholder />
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

          <footer className="flex min-h-13 items-center justify-between gap-4 py-1.5 pr-5 pl-2 text-xs leading-4 text-muted-foreground">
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
            <p role="status" className="ml-auto pl-3 text-right text-pretty">
              {t(
                isWriting
                  ? "aiAnswerWriting"
                  : state === "incomplete"
                    ? "aiAnswerIncomplete"
                    : "aiAnswerNote",
              )}
            </p>
          </footer>
        </div>
      </section>
    </AnswerLinksContext>
  );
}

function AnswerPlaceholder() {
  return (
    <div aria-hidden="true" className="space-y-3.5 pt-2">
      {["w-full", "w-11/12", "w-4/5", "w-full", "w-5/6", "w-2/3"].map(
        (width, index) => (
          <Skeleton
            // biome-ignore lint/suspicious/noArrayIndexKey: The placeholders never change.
            key={index}
            className={cn("h-3 animate-pulse bg-accent", width)}
            style={{ animationDelay: `${index * 120}ms` }}
          />
        ),
      )}
    </div>
  );
}
