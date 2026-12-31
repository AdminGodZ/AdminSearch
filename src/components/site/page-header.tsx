import { BrandLink } from "@/components/site/brand";
import { HeaderActions } from "@/components/site/header";

export function PageHeader() {
  return (
    <header className="flex h-16 items-center justify-between px-4 md:h-18 md:px-6">
      <BrandLink />
      <HeaderActions />
    </header>
  );
}
