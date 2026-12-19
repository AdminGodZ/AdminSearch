import { BrandLink } from "@/components/site/brand";
import { Header } from "@/components/site/header";

export function PageHeader() {
  return (
    <section className="border-b border-border/70 px-4 py-4 sm:px-8 sm:py-6 lg:px-10">
      <div className="flex w-full items-center justify-between gap-2 sm:gap-4">
        <BrandLink />
        <Header className="w-auto" />
      </div>
    </section>
  );
}
