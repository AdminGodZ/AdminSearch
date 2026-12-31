"use client";

import { ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useId, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  AnswerNote,
  AnswerPlaceholder,
  AnswerText,
} from "@/features/search/components/ai-answer-text";
import {
  CardFooter,
  CardHeader,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import type { SiteOptions } from "@/features/search/components/cards/site-offers";
import {
  QueryLink,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { useAiAnswer } from "@/features/search/components/use-ai-answer";
import {
  addQuestions,
  askQuestion,
  keepQuestionAnswer,
  readQuestionAnswer,
  toPageAnswer,
} from "@/features/search/lib/questions";
import { mergeSearchParams } from "@/features/search/lib/url-state";
import type {
  AiAnswer,
  Question,
  QuestionAnswer,
  QuestionsCard,
} from "@/features/search/types";
import { cn } from "@/lib/utils";

type Options = SiteOptions & { navigation: SuggestionNavigation };

function ResultsLink({
  navigation,
  question,
}: {
  navigation: SuggestionNavigation;
  question: string;
}) {
  const t = useTranslations("Search");

  return (
    <Button asChild variant="ghost" className="px-3 text-foreground">
      <QueryLink
        {...navigation}
        query={question}
        aria-label={`${t("questionSearch")}: ${question}`}
      >
        {t("questionSearch")}
      </QueryLink>
    </Button>
  );
}

/** What Google's AI writes about a question, as it is being written. */
function WrittenAnswer({
  answer: initial,
  navigation,
  onEnd,
  question,
  ...options
}: Options & {
  answer: AiAnswer;
  onEnd: (answer: AiAnswer) => void;
  question: string;
}) {
  const answer = useAiAnswer(initial, { onEnd });

  return (
    <AnswerText
      {...options}
      answer={answer}
      className="px-3 pt-1"
      footerClassName="flex-wrap justify-start gap-x-1 gap-y-0 pr-3"
    >
      <ResultsLink navigation={navigation} question={question} />
      <AnswerNote
        answer={answer}
        className="max-sm:mr-auto max-sm:mb-1.5 max-sm:ml-0"
      />
    </AnswerText>
  );
}

/** Looks the answer up once it is on the page, and shows it. */
function Answer({
  onQuestions,
  question,
  ...options
}: Options & {
  onQuestions: (questions: Question[]) => void;
  question: string;
}) {
  const { navigation } = options;
  const t = useTranslations("Search");
  const locale = useLocale();
  // The filters of the search that the question belongs to. They must not
  // change while the next search is on its way.
  const [params] = useState(() =>
    mergeSearchParams(navigation.target, {
      q: question,
      page: null,
      tab: null,
      timeRange: null,
    }).toString(),
  );
  const key = `${locale}?${params}`;
  const [answer, setAnswer] = useState(() => readQuestionAnswer(key));
  const [error, setError] = useState<string>();
  const isAsking = !answer && error === undefined;

  const show = (found: QuestionAnswer) => {
    keepQuestionAnswer(key, found);
    setAnswer(found);
  };
  const receive = useEffectEvent((found: QuestionAnswer) => {
    show(found);
    onQuestions(found.questions);
  });
  const fail = useEffectEvent((reason: Error) =>
    setError(reason.message || t("requestFailed")),
  );

  // The question was opened; nothing else asks for its answer.
  // react-doctor-disable-next-line no-fetch-in-effect, react-doctor/no-set-state-after-await-in-effect
  useEffect(() => {
    if (!isAsking) return;

    const controller = new AbortController();
    const { signal } = controller;
    askQuestion(params, signal).then(
      (found) => {
        if (!signal.aborted) receive(found);
      },
      (reason: Error) => {
        if (!signal.aborted) fail(reason);
      },
    );
    return () => controller.abort();
  }, [params, isAsking]);

  const aiAnswer = answer?.aiAnswer;
  const page = useMemo(
    () => answer?.result && toPageAnswer(answer.result),
    [answer],
  );

  if (error !== undefined) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-4 py-1.5 pr-1 pl-3 text-sm leading-5 text-destructive"
      >
        {error}
        <Button
          variant="ghost"
          className="text-foreground"
          onClick={() => setError(undefined)}
        >
          {t("retry")}
        </Button>
      </div>
    );
  }

  if (!answer) {
    return (
      <div className="px-3 pb-6">
        <p role="status" className="sr-only">
          {t("questionLooking")}
        </p>
        <AnswerPlaceholder lines={3} />
      </div>
    );
  }

  if (aiAnswer && aiAnswer.state !== "none") {
    return (
      <WrittenAnswer
        {...options}
        answer={aiAnswer}
        question={question}
        onEnd={(written) => show({ ...answer, aiAnswer: written })}
      />
    );
  }

  return page ? (
    <AnswerText
      {...options}
      answer={page}
      className="px-3 pt-1"
      footerClassName="flex-wrap justify-start gap-x-1 gap-y-0 pr-3"
    >
      <ResultsLink navigation={navigation} question={question} />
    </AnswerText>
  ) : (
    <div className="flex items-center justify-between gap-4 py-1.5 pr-1 pl-3 text-sm leading-5 text-muted-foreground">
      <p role="status">{t("questionNone")}</p>
      <ResultsLink navigation={navigation} question={question} />
    </div>
  );
}

function QuestionRow({
  question: { text, topic },
  ...options
}: Options & {
  onQuestions: (questions: Question[]) => void;
  question: Question;
}) {
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  // It stays there when it is closed again, and goes on being written.
  const [wasOpen, setWasOpen] = useState(false);

  return (
    <li>
      <h3>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={id}
          onClick={() => {
            setIsOpen(!isOpen);
            setWasOpen(true);
          }}
          className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-4 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-hover"
        >
          <span
            className={cn(
              "min-w-0 text-[15px] leading-[1.375rem] text-pretty wrap-break-word",
              isOpen && "font-medium",
            )}
          >
            {topic ? (
              <>
                <span className="font-medium">{topic}</span>
                <span className="sr-only">: </span>
                <span className="block text-[13px] leading-5 text-muted-foreground">
                  {text}
                </span>
              </>
            ) : (
              text
            )}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
              isOpen && "rotate-180",
            )}
            strokeWidth={1.75}
          />
        </button>
      </h3>
      <div
        id={id}
        inert={!isOpen}
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-out",
          isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          {wasOpen ? <Answer {...options} question={text} /> : null}
        </div>
      </div>
    </li>
  );
}

/** Questions of others, each with an answer that is looked up on a click. */
export function QuestionsCardPanel({
  card: { questions: first, title },
  faviconResolver,
  navigation,
  openInNewTab,
  showFavicons,
}: Options & { card: QuestionsCard }) {
  const t = useTranslations("Search");
  const id = useId();
  const [questions, setQuestions] = useState(first);

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} />
      <ul className="-mx-2 mt-3 rounded-2xl bg-raised p-1.5">
        {questions.map((question) => (
          <QuestionRow
            key={question.text}
            question={question}
            onQuestions={(found) =>
              setQuestions((current) => addQuestions(current, found))
            }
            faviconResolver={faviconResolver}
            navigation={navigation}
            openInNewTab={openInNewTab}
            showFavicons={showFavicons}
          />
        ))}
      </ul>
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
