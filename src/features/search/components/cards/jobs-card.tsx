"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  CardFooter,
  CardHeader,
  CardShell,
  OpeningItem,
} from "@/features/search/components/cards/card-shell";
import {
  OfferButton,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import { ResultImage } from "@/features/search/components/result-image";
import type { JobItem, JobsCard } from "@/features/search/types";
import { cn } from "@/lib/utils";

type Options = SiteOptions & { showThumbnails: boolean };

/** More than that is cut off until somebody wants all of it. */
const FIRST_TEXT = 500;

function CompanyLogo({
  job: { company, logo },
  showThumbnails,
}: Pick<Options, "showThumbnails"> & { job: JobItem }) {
  return (
    <ResultImage
      alt=""
      className="size-10 shrink-0 self-start rounded-lg bg-white object-contain"
      fallback={
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center self-start rounded-lg bg-accent text-[15px] font-medium text-muted-foreground"
        >
          {company.charAt(0)}
        </span>
      }
      sources={[showThumbnails ? logo : undefined]}
    />
  );
}

/** What the company writes about the job. */
function Description({ text }: { text: string }) {
  const t = useTranslations("Search");
  const [isOpen, setIsOpen] = useState(false);
  const isLong = text.length > FIRST_TEXT;

  return (
    <>
      <p
        className={cn(
          "mt-3 text-sm leading-[1.6] whitespace-pre-line text-body wrap-anywhere",
          isLong && !isOpen && "line-clamp-6",
        )}
      >
        {text}
      </p>
      {isLong ? (
        <Button
          variant="ghost"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
          className="mt-1 -ml-2.5 h-8 px-2.5 text-[13px]"
        >
          {t(isOpen ? "showLess" : "showMore")}
        </Button>
      ) : null}
    </>
  );
}

function JobRow({
  job,
  showThumbnails,
  ...options
}: Options & { job: JobItem }) {
  const { company, facts, notes, offers, text, title } = job;
  const t = useTranslations("Search");
  const [place, ...sources] = notes;

  return (
    <OpeningItem
      summary={() => (
        <span className="flex min-w-0 flex-1 gap-3">
          <CompanyLogo job={job} showThumbnails={showThumbnails} />
          <span className="min-w-0 flex-1 text-[13px] leading-5 text-muted-foreground">
            <span className="block text-[15px] leading-[1.375rem] font-medium text-pretty wrap-break-word text-foreground">
              {title}
            </span>
            <span className="block text-foreground">
              {[company, place].filter(Boolean).join(" · ")}
            </span>
            <span className="block">{[...facts, ...sources].join(" · ")}</span>
          </span>
        </span>
      )}
    >
      <div className="px-3 pt-1 pb-3 sm:pl-16">
        <p className="text-[13px] leading-5 text-muted-foreground">
          {t("jobApply")}
        </p>
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {offers.map((offer) => (
            <li key={offer.page.site} className="max-w-full">
              <OfferButton
                {...options}
                offers={[offer]}
                label={`${title}, ${t("jobApply")}`}
                className="max-w-full"
              >
                {offer.page.site}
              </OfferButton>
            </li>
          ))}
        </ul>
        {text ? <Description text={text} /> : null}
      </div>
    </OpeningItem>
  );
}

/** Job offers, each with what the company writes and where to apply. */
export function JobsCardPanel({
  card: { jobs, title },
  faviconResolver,
  openInNewTab,
  showFavicons,
  showThumbnails,
}: Options & { card: JobsCard }) {
  const t = useTranslations("Search");
  const id = useId();

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} />
      <ul className="-mx-2 mt-3 rounded-2xl bg-raised p-1.5">
        {jobs.map((job) => (
          <JobRow
            key={`${job.title} ${job.company} ${job.notes[0]}`}
            job={job}
            faviconResolver={faviconResolver}
            openInNewTab={openInNewTab}
            showFavicons={showFavicons}
            showThumbnails={showThumbnails}
          />
        ))}
      </ul>
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
