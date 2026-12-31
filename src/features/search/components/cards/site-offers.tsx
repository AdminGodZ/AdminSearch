"use client";

import { ChevronDown } from "lucide-react";
import Image from "next/image";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ShowAllButton } from "@/features/search/components/cards/card-shell";
import { hostOf } from "@/features/search/components/result-source";
import { getFaviconUrl } from "@/features/search/lib/favicon-url";
import type { SiteOffer, SitePage } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** How links to other sites look and open. */
export type SiteOptions = {
  faviconResolver: string;
  openInNewTab: boolean;
  showFavicons: boolean;
};

export const hrefOf = ({ openUrl, url }: SitePage) => openUrl ?? url;

export const external = (openInNewTab: boolean) =>
  openInNewTab ? { target: "_blank", rel: "noreferrer noopener" } : {};

/** The logo of a service, else the icon of its site, else its first letter. */
export function SiteLogo({
  className,
  faviconResolver,
  offer: { logo, page },
  showFavicons,
}: SiteOptions & {
  className?: string;
  offer: Pick<SiteOffer, "logo" | "page">;
}) {
  const [isMissing, setIsMissing] = useState(false);
  const source =
    logo ??
    (showFavicons && page.url
      ? getFaviconUrl(hostOf(page.url), faviconResolver)
      : undefined);

  return source && !isMissing ? (
    <Image
      src={source}
      alt=""
      width={40}
      height={40}
      unoptimized
      referrerPolicy="no-referrer"
      // Many of them are made for white only.
      className={cn(
        "size-8 shrink-0 rounded-lg bg-white object-contain",
        !logo && "p-1",
        className,
      )}
      onError={() => setIsMissing(true)}
    />
  ) : (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-[13px] font-medium text-muted-foreground",
        className,
      )}
    >
      {page.site.charAt(0)}
    </span>
  );
}

/** A row of a list, which leads to a page if there is one. */
export function LinkRow({
  children,
  className,
  openInNewTab,
  page,
}: {
  children: ReactNode;
  className?: string;
  openInNewTab: boolean;
  page?: SitePage;
}) {
  const href = page && hrefOf(page);
  const rowClassName = cn(
    "flex items-center gap-3 rounded-xl px-2.5 py-2",
    className,
  );

  return href ? (
    <a
      href={href}
      {...external(openInNewTab)}
      className={cn(rowClassName, "transition-colors hover:bg-hover")}
    >
      {children}
    </a>
  ) : (
    <div className={rowClassName}>{children}</div>
  );
}

/** Where to get something, one site below the other. */
export function OfferList({
  buttonClassName,
  className,
  first,
  label,
  offers,
  ...options
}: SiteOptions & {
  buttonClassName?: string;
  className?: string;
  /** The others open on request. */
  first: number;
  label: string;
  offers: SiteOffer[];
}) {
  const [isOpen, setIsOpen] = useState(false);
  // One more line instead of a button that opens one line.
  const isLong = offers.length > first + 1;

  return (
    <>
      <ul aria-label={label} className={className}>
        {(isLong && !isOpen ? offers.slice(0, first) : offers).map((offer) => {
          const { page, price, terms } = offer;
          return (
            <li key={page.site} className="min-w-0">
              <LinkRow
                page={page}
                openInNewTab={options.openInNewTab}
                className="min-h-12 py-1.5"
              >
                <SiteLogo offer={offer} {...options} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm leading-5 text-foreground">
                    {page.site}
                  </span>
                  {terms ? (
                    <span className="block text-xs leading-4 text-pretty text-muted-foreground">
                      {terms}
                    </span>
                  ) : null}
                </span>
                {price ? (
                  <span className="shrink-0 text-sm leading-5 font-medium text-foreground tabular-nums">
                    {price}
                  </span>
                ) : null}
              </LinkRow>
            </li>
          );
        })}
      </ul>
      {isLong ? (
        <ShowAllButton
          count={offers.length}
          isOpen={isOpen}
          onToggle={() => setIsOpen(!isOpen)}
          className={buttonClassName}
        />
      ) : null}
    </>
  );
}

const buttonClassName = "h-8 gap-1.5 rounded-full px-3 text-[13px]";

/** A button that lists the sites, or leads to the only one. */
export function OfferButton({
  children,
  className,
  label,
  offers,
  ...options
}: SiteOptions & {
  /** What a button with several sites behind it is called. */
  children: ReactNode;
  className?: string;
  /** The same with what it is about, for example "Watch: Pilot". */
  label: string;
  offers: SiteOffer[];
}) {
  const [only, ...others] = offers;
  if (!only) return null;

  if (!others.length) {
    return (
      <Button asChild className={cn(buttonClassName, className)}>
        <a
          href={hrefOf(only.page)}
          {...external(options.openInNewTab)}
          aria-label={`${label}: ${only.page.site}`}
        >
          {only.page.site}
        </a>
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={label}
          className={cn(buttonClassName, "pr-2", className)}
        >
          {children}
          <ChevronDown
            aria-hidden="true"
            className="size-3.5 text-muted-foreground"
            strokeWidth={2}
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-72">
        {offers.map((offer) => (
          <DropdownMenuItem key={offer.page.site} asChild>
            <a href={hrefOf(offer.page)} {...external(options.openInNewTab)}>
              <SiteLogo
                offer={offer}
                {...options}
                className="size-6 rounded-md"
              />
              <span className="min-w-0">
                <span className="block truncate leading-5">
                  {offer.page.site}
                </span>
                {offer.terms ? (
                  <span className="block text-xs leading-4 text-muted-foreground">
                    {offer.terms}
                  </span>
                ) : null}
              </span>
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
