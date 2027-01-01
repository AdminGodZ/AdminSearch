import {
  createContext,
  createElement,
  Fragment,
  type ReactNode,
  use,
} from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CopyButton } from "@/features/search/components/copy-button";
import { ListenButton } from "@/features/search/components/listen-button";
import { SiteFavicon } from "@/features/search/components/site-favicon";
import { groupMarks } from "@/features/search/lib/ai-answer";
import { getFaviconUrl } from "@/features/search/lib/favicon-url";
import { getSiteLabel } from "@/features/search/lib/site-label";
import type {
  AnswerBlock,
  AnswerSource,
  AnswerSpan,
  MathNode,
} from "@/features/search/types";
import { cn } from "@/lib/utils";

export type AnswerLinks = {
  sources: AnswerSource[];
  openInNewTab: boolean;
  showFavicons: boolean;
  faviconResolver: string;
  /** Names the button that copies a program. */
  copyCodeLabel: string;
};

/** What the parts of an answer need to link to its sources. */
export const AnswerLinksContext = createContext<AnswerLinks>({
  sources: [],
  openInNewTab: true,
  showFavicons: true,
  faviconResolver: "google",
  copyCodeLabel: "",
});

function hostOf({ url }: AnswerSource) {
  return URL.parse(url)?.hostname.replace(/^www\./u, "") ?? url;
}

function SourceLink({
  children,
  source,
  ...props
}: React.ComponentProps<"a"> & { source: AnswerSource }) {
  const { openInNewTab } = use(AnswerLinksContext);

  return (
    <a
      {...props}
      href={source.openUrl ?? source.url}
      target={openInNewTab ? "_blank" : undefined}
      rel={openInNewTab ? "noreferrer noopener" : undefined}
    >
      {children}
    </a>
  );
}

/** Icon, title and site of a source, as in the list below the answer. */
function SourceLabel({ source }: { source: AnswerSource }) {
  const { faviconResolver, showFavicons } = use(AnswerLinksContext);
  const host = hostOf(source);

  return (
    <>
      {showFavicons ? (
        <SiteFavicon src={getFaviconUrl(host, faviconResolver)} />
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm leading-5 wrap-anywhere">
          {source.title}
        </span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">
          {host}
        </span>
      </span>
    </>
  );
}

export function SourceList() {
  const { sources } = use(AnswerLinksContext);

  return (
    <ul className="-mx-3 grid gap-x-1 sm:grid-cols-2">
      {sources.map((source, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Sources are only ever added at the end.
        <li key={index}>
          <SourceLink
            source={source}
            className="flex items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-hover"
          >
            <SourceLabel source={source} />
          </SourceLink>
        </li>
      ))}
    </ul>
  );
}

const citationClassName =
  "relative mx-0.5 inline-flex h-5 max-w-44 cursor-pointer items-center rounded-full bg-accent px-1.5 align-[0.08em] text-[11px] leading-5 text-muted-foreground transition-colors before:absolute before:-inset-x-0.5 before:-inset-y-2 hover:bg-selected hover:text-selected-foreground data-open:bg-selected data-open:text-selected-foreground";

/** The sources of a statement, right behind it. */
function Citation({ cites }: { cites: number[] }) {
  const { sources } = use(AnswerLinksContext);
  const cited = cites.flatMap((index) => sources[index] ?? []);
  const [first] = cited;

  if (!first) return null;

  const label = (
    <>
      <span className="truncate">
        {first.site ?? getSiteLabel(hostOf(first))}
      </span>
      {cited.length > 1 ? (
        <span className="ml-1 shrink-0">+{cited.length - 1}</span>
      ) : null}
    </>
  );

  if (cited.length === 1) {
    return (
      <SourceLink
        source={first}
        title={first.title}
        className={citationClassName}
      >
        {label}
      </SourceLink>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={citationClassName}>
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80 max-w-[90vw]">
        {cites.map((index) =>
          sources[index] ? (
            <DropdownMenuItem key={index} asChild>
              <SourceLink source={sources[index]}>
                <SourceLabel source={sources[index]} />
              </SourceLink>
            </DropdownMenuItem>
          ) : null,
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function renderMath(node: MathNode, key: number): ReactNode {
  if (typeof node === "string") return node;
  const [tag, attributes, ...content] = node;
  return createElement(tag, { ...attributes, key }, content.map(renderMath));
}

function Formula({ span }: { span: Extract<AnswerSpan, { latex: string }> }) {
  return createElement(
    "math",
    {
      display: span.block ? "block" : "inline",
      "aria-label": span.latex,
      className: cn(
        "text-[1.1em] text-foreground [font-family:math]",
        span.block && "my-2 max-w-full overflow-x-auto overflow-y-hidden py-1",
      ),
    },
    renderMath(["mrow", {}, ...span.math], 0),
  );
}

function TextSpan({ span }: { span: Extract<AnswerSpan, { text: string }> }) {
  const { sources } = use(AnswerLinksContext);
  const source = span.link === undefined ? undefined : sources[span.link];
  let content: ReactNode = span.text;

  if (span.code) {
    content = (
      <code className="rounded-md bg-accent px-1 py-0.5 font-code text-[0.88em] wrap-anywhere text-foreground">
        {content}
      </code>
    );
  }
  if (span.italic) content = <em>{content}</em>;
  if (span.bold) {
    content = (
      <strong className="font-semibold text-foreground">{content}</strong>
    );
  }
  if (source) {
    content = (
      <SourceLink source={source} className="inline-link">
        {content}
      </SourceLink>
    );
  }

  return content;
}

/** What Google marks as the heart of an answer, as with a highlighter. */
function Marked({ children }: { children: ReactNode }) {
  return (
    <mark className="-mx-0.5 rounded-md bg-mark box-decoration-clone px-0.5 py-px text-foreground">
      {children}
    </mark>
  );
}

function Spans({ content }: { content: AnswerSpan[] }) {
  return groupMarks(content).map(({ isMarked, spans, start }) => {
    const parts = spans.map((span, index) => {
      // Text is only ever added at the end.
      const key = start + index;
      if ("cites" in span) return <Citation key={key} cites={span.cites} />;
      if ("latex" in span) return <Formula key={key} span={span} />;
      return <TextSpan key={key} span={span} />;
    });

    return isMarked ? (
      <Marked key={start}>{parts}</Marked>
    ) : (
      <Fragment key={start}>{parts}</Fragment>
    );
  });
}

function Program({ language, text }: { language?: string; text: string }) {
  const { copyCodeLabel } = use(AnswerLinksContext);

  return (
    <div className="appear relative rounded-2xl bg-raised">
      <div className="flex h-10 items-center justify-between pr-1 pl-4 text-xs text-muted-foreground">
        {language}
        <CopyButton
          label={copyCodeLabel}
          text={text}
          className="ml-auto size-9"
        />
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Long lines can only be scrolled to from the keyboard with focus. */}
      <pre tabIndex={0} className="overflow-x-auto rounded-2xl px-4 pb-4">
        <code className="font-code text-[13px] leading-[1.6] text-foreground">
          {text}
        </code>
      </pre>
    </div>
  );
}

function Table({ block }: { block: Extract<AnswerBlock, { type: "table" }> }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: A wide table can only be scrolled to from the keyboard with focus.
    <div tabIndex={0} className="appear -mx-1 overflow-x-auto rounded-2xl px-1">
      <table className="w-full border-separate border-spacing-x-0 border-spacing-y-0.5 text-left text-sm leading-[1.5]">
        {block.head.length ? (
          <thead>
            <tr>
              {block.head.map((cell, index) => (
                <th
                  // biome-ignore lint/suspicious/noArrayIndexKey: Columns keep their place.
                  key={index}
                  scope="col"
                  className="min-w-28 px-3.5 py-1.5 align-bottom text-[13px] font-medium text-muted-foreground"
                >
                  <Spans content={cell} />
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {block.rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Rows are only ever added at the end.
            <tr key={index} className="group/row">
              {row.map((cell, column) => (
                <td
                  // biome-ignore lint/suspicious/noArrayIndexKey: Columns keep their place.
                  key={column}
                  className="min-w-28 bg-raised px-3.5 py-2.5 align-top first:rounded-l-md last:rounded-r-md group-first/row:first:rounded-tl-2xl group-first/row:last:rounded-tr-2xl group-last/row:first:rounded-bl-2xl group-last/row:last:rounded-br-2xl"
                >
                  <Spans content={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The word that is explained, to read and to hear. */
function Word({
  block: { phonetic, sound, text },
}: {
  block: Extract<AnswerBlock, { type: "word" }>;
}) {
  return (
    <div className="appear flex items-center gap-3 pb-1">
      {sound ? <ListenButton sound={sound} word={text} /> : null}
      <p className="min-w-0 wrap-break-word">
        <span className="block text-xl leading-7 font-medium tracking-[-0.01em] text-foreground">
          {text}
        </span>
        {phonetic ? (
          // The app's own font has no phonetic signs.
          <span className="block font-[system-ui] text-sm leading-5 text-muted-foreground">
            {phonetic}
          </span>
        ) : null}
      </p>
    </div>
  );
}

function Block({ block }: { block: AnswerBlock }) {
  switch (block.type) {
    case "heading": {
      const Heading = block.level === 3 ? "h3" : "h4";
      return (
        <Heading
          className={cn(
            "appear pt-1.5 font-semibold text-foreground",
            block.level === 3 ? "text-base leading-6" : "text-[15px] leading-6",
          )}
        >
          <Spans content={block.content} />
        </Heading>
      );
    }
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List
          className={cn(
            "space-y-1.5 pl-5 marker:text-muted-foreground",
            block.ordered ? "list-decimal" : "list-disc",
          )}
        >
          {block.items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: Items are only ever added at the end.
            <li key={index} className="appear space-y-1.5 pl-1">
              <AnswerBlocks blocks={item} />
            </li>
          ))}
        </List>
      );
    }
    case "table":
      return <Table block={block} />;
    case "code":
      return <Program language={block.language} text={block.text} />;
    case "word":
      return <Word block={block} />;
    default:
      return (
        <p className="appear">
          <Spans content={block.content} />
        </p>
      );
  }
}

export function AnswerBlocks({ blocks }: { blocks: AnswerBlock[] }) {
  return blocks.map((block, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: Blocks are only ever added at the end.
    <Block key={index} block={block} />
  ));
}
