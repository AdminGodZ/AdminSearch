"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

import {
  CardFooter,
  CardHeader,
  CardShell,
} from "@/features/search/components/cards/card-shell";
import {
  external,
  hrefOf,
  SiteLogo,
  type SiteOptions,
} from "@/features/search/components/cards/site-offers";
import type { LinksCard } from "@/features/search/types";

/** Papers about the subject, or sites that have a list of what is wanted. */
export function LinksCardPanel({
  card: { items, title },
  faviconResolver,
  openInNewTab,
  showFavicons,
}: SiteOptions & { card: LinksCard }) {
  const t = useTranslations("Search");
  const id = useId();
  const options = { faviconResolver, openInNewTab, showFavicons };

  return (
    <CardShell labelledBy={`${id}-title`}>
      <CardHeader id={`${id}-title`} title={title} />
      <ul className="-mx-2 mt-3 rounded-2xl bg-raised p-1.5">
        {items.map((item) => (
          <li key={`${item.page.site} ${item.title}`}>
            <a
              href={hrefOf(item.page)}
              {...external(openInNewTab)}
              className="flex items-center gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover"
            >
              <SiteLogo offer={item} {...options} />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-[15px] leading-[1.375rem] text-pretty wrap-break-word">
                  {item.title}
                </span>
                <span className="block truncate text-[13px] leading-5 text-muted-foreground">
                  {[item.page.site, ...item.facts].join(" · ")}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      <CardFooter notes={[t("cardsBy")]} />
    </CardShell>
  );
}
