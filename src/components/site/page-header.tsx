import { BrandLink } from "@/components/site/brand";
import { HeaderActions } from "@/components/site/header";

/** The home page has the name above its search field instead. */
export function PageHeader({ isHome = false }: { isHome?: boolean }) {
  return (
    <header className="flex h-14 items-center justify-between px-4 md:h-18 md:px-6">
      {isHome ? null : <BrandLink />}
      <HeaderActions className="ml-auto" />
    </header>
  );
}
