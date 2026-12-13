import Link from "next/link";

import { Header } from "@/components/site/header";

/** Wordmark and header controls shared by the standalone content pages. */
export function PageHeader() {
  return (
    <section className="border-b border-border/70 px-4 py-4 sm:px-8 sm:py-6 lg:px-10">
      <div className="flex w-full items-center justify-between gap-2 sm:gap-4">
        <Link
          href="/"
          className="inline-flex h-12 items-center text-[18px] min-[360px]:text-[22px] leading-none font-semibold tracking-tight text-foreground select-none sm:h-14 sm:text-[26px]"
        >
          AdminSearch
        </Link>

        <Header className="w-auto" />
      </div>
    </section>
  );
}
