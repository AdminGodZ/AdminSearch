// Reads the questions that Google shows between the results: "People also ask"
// and "Things to know". It writes the answers itself, only after a click, so
// there are none in the page.

import { placeCard } from "./google-place.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  isElement,
  queryAll,
  queryOne,
} from "./html.ts";
import type { EngineCard } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardQuestions: "[data-initq]",
  cardQuestionsTitle: '[role="heading"][aria-level="2"]',
  cardQuestionsItem: "[data-q]",
  /** One subject of "Things to know". */
  cardTopic: '[data-attrid^="lab/title/"]',
  cardTopicQuestion: ".VnhmVe",
};

const MAX_QUESTIONS = 8;
const MAX_TEXT = 200;
/** Google often puts them first. Some results are of more use there. */
const MIN_RESULTS = 2;
/** The heading is not far above the first subject. */
const MAX_STEPS = 12;

type Selectors = typeof DEFAULTS;

function place(document: Document, block: Element, selectors: Selectors) {
  const { after = 0 } = placeCard(document, block, selectors);
  return Math.max(after, MIN_RESULTS);
}

function readQuestions(
  document: Document,
  selectors: Selectors,
): EngineCard | undefined {
  const block = queryOne(document, selectors.cardQuestions);
  if (!block) return undefined;

  const title = createReader(block)(selectors.cardQuestionsTitle);
  const questions = queryAll(block, selectors.cardQuestionsItem)
    .slice(0, MAX_QUESTIONS)
    .flatMap((item) => {
      const text = shortText(elementAttr(item, "data-q"), MAX_TEXT);
      return text ? [{ text }] : [];
    });
  return title && questions.length
    ? {
        kind: "questions",
        title,
        questions,
        after: place(document, block, selectors),
      }
    : undefined;
}

/** The smallest block around `inner` that has a heading, and its text. */
function findTitle(inner: Element, selectors: Selectors) {
  let block = inner.parent;

  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (!block || !isElement(block)) return undefined;
    const title = createReader(block)(selectors.cardQuestionsTitle);
    if (title) return { block, title };
    block = block.parent;
  }

  return undefined;
}

function readTopics(
  document: Document,
  selectors: Selectors,
): EngineCard | undefined {
  const topics = queryAll(document, selectors.cardTopic);
  const heading = topics[0] && findTitle(topics[0], selectors);
  if (!heading) return undefined;

  const questions = topics.slice(0, MAX_QUESTIONS).flatMap((item) => {
    const text = createReader(item)(selectors.cardTopicQuestion, MAX_TEXT);
    const topic = shortText(
      elementAttr(item, "data-attrid")?.split("/").slice(2).join("/"),
    );
    return text ? [{ text, topic }] : [];
  });
  return questions.length
    ? {
        kind: "questions",
        title: heading.title,
        questions,
        after: place(document, heading.block, selectors),
      }
    : undefined;
}

/** What others ask about the subject of the search. */
export function readGoogleQuestions(
  document: Document,
  extra: Record<string, string> = {},
): (EngineCard | undefined)[] {
  const selectors: Selectors = { ...DEFAULTS, ...extra };

  return [readQuestions(document, selectors), readTopics(document, selectors)];
}
