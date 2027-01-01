import type {
  AiAnswer,
  AiAnswerUpdate,
  AnswerBlock,
  AnswerSpan,
  SearchExtras,
} from "@/features/search/types";
import { normalizeWebUrl } from "./safe-url.ts";

const STATES: AiAnswer["state"][] = [
  "waiting",
  "writing",
  "done",
  "incomplete",
  "none",
];
/** Characters in a line of the answer on a wide screen. */
const LINE_LENGTH = 80;

export function isFinalAnswer({ state }: AiAnswer) {
  return state !== "waiting" && state !== "writing";
}

/** An answer that nothing more will come of. */
export function endAiAnswer(answer: AiAnswer): AiAnswer {
  return isFinalAnswer(answer)
    ? answer
    : { ...answer, state: answer.blocks.length ? "incomplete" : "none" };
}

/** Whether stored data still has the shape and the links of an answer. */
export function isAiAnswer(value: unknown): value is AiAnswer {
  const answer = value as Partial<AiAnswer> | null | undefined;
  return (
    typeof answer?.id === "string" &&
    STATES.some((state) => state === answer.state) &&
    Array.isArray(answer.blocks) &&
    Array.isArray(answer.sources) &&
    answer.sources.every(
      (source) =>
        typeof source?.title === "string" &&
        Boolean(normalizeWebUrl(source.url)) &&
        (source.site === undefined || typeof source.site === "string") &&
        (source.openUrl === undefined ||
          /^\/api\/open\?/u.test(String(source.openUrl))),
    )
  );
}

type FollowOptions = {
  onChange: (answer: AiAnswer) => void;
  /** Without it, cards and info box are not asked for. */
  onExtras?: (extras: SearchExtras) => void;
  signal: AbortSignal;
};

/**
 * Reports every state of an answer that is still being written, until the
 * last one. Resolves early when the connection ends before that.
 */
export async function followAiAnswer(
  id: string,
  { onChange, onExtras, signal }: FollowOptions,
) {
  const params = new URLSearchParams({ id });
  if (onExtras) params.set("extras", "1");

  const response = await fetch(`/api/answer?${params}`, {
    signal,
    cache: "no-store",
  });

  if (!response.ok || !response.body) return;

  let unread = "";

  for await (const text of readText(response.body)) {
    unread += text;
    const lines = unread.split("\n");
    unread = lines.pop() ?? "";
    // Each line is the whole answer, so only the latest one counts.
    let latest: AiAnswer | undefined;

    for (const line of lines.filter(Boolean)) {
      const { area, cards, infoboxes, ...answer } = JSON.parse(
        line,
      ) as AiAnswerUpdate;
      if (cards && infoboxes) onExtras?.({ area, cards, infoboxes });
      latest = answer;
    }

    if (latest) onChange(latest);
  }
}

/** Not every browser can iterate over a stream itself. */
async function* readText(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();

  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield decoder.decode(value, { stream: true });
  }
}

type SpanGroup = {
  isMarked: boolean;
  spans: AnswerSpan[];
  /** Where the first span is in the text. */
  start: number;
};

/**
 * Puts neighbors together that are marked. A mark goes on through bold and
 * italic text and links, and is one surface for all of it.
 */
export function groupMarks(content: AnswerSpan[]): SpanGroup[] {
  const groups: SpanGroup[] = [];

  content.forEach((span, start) => {
    const isMarked = "text" in span && Boolean(span.mark);
    const last = groups.at(-1);

    if (last?.isMarked === isMarked) last.spans.push(span);
    else groups.push({ isMarked, spans: [span], start });
  });

  return groups;
}

function spansToText(spans: AnswerSpan[]) {
  return spans
    .map((span) =>
      "text" in span ? span.text : "latex" in span ? span.latex : "",
    )
    .join("");
}

/** The answer as plain text, for the clipboard. */
export function answerToText(blocks: AnswerBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "list":
          return block.items
            .map((item, index) => {
              const marker = block.ordered ? `${index + 1}. ` : "- ";
              const indent = " ".repeat(marker.length);
              return (
                marker + answerToText(item).replace(/\n+/gu, `\n${indent}`)
              );
            })
            .join("\n");
        case "table":
          return [block.head, ...block.rows]
            .filter((row) => row.length)
            .map((row) => row.map(spansToText).join("\t"))
            .join("\n");
        case "code":
          return block.text;
        case "word":
          return [block.text, block.phonetic].filter(Boolean).join(" ");
        default:
          return spansToText(block.content);
      }
    })
    .join("\n\n");
}

/** Roughly how many lines the answer takes, before a browser measures it. */
export function estimateLines(blocks: AnswerBlock[]): number {
  const linesOf = (length: number) => Math.ceil(length / LINE_LENGTH) + 0.4;

  return blocks.reduce((lines, block) => {
    switch (block.type) {
      case "list":
        return (
          lines +
          block.items.reduce((sum, item) => sum + estimateLines(item), 0)
        );
      case "table":
        return lines + block.rows.length * 1.5 + 1.5;
      case "code":
        return lines + block.text.split("\n").length + 2;
      case "word":
        return lines + 2;
      default:
        return lines + linesOf(spansToText(block.content).length);
    }
  }, 0);
}
