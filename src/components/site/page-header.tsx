import Link from "next/link";

import { Header } from "@/components/site/header";

/** Wordmark and header controls shared by the standalone content pages. */
export function PageHeader() {
  return (
    <section className="border-b border-border/70 px-6 py-6 sm:px-8 lg:px-10">
      <div className="flex w-full items-center justify-between gap-4">
        <Link
          href="/"
          className="inline-flex h-12 items-center text-[24px] leading-none font-semibold tracking-tight text-foreground select-none sm:h-14 sm:text-[26px]"
        >
          AdminSearch
        </Link>

        <Header className="w-auto" />
      </div>
    </section>
  );
}
