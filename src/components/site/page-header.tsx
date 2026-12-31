import { Brand, BrandLink } from "@/components/site/brand";
import { HeaderActions } from "@/components/site/header";

/** The name has the same place on every page, so it never moves. */
export function PageHeader({ isHome = false }: { isHome?: boolean }) {
  return (
    <header className="flex h-14 items-center justify-between px-4 md:h-18 md:px-6">
      {isHome ? (
        <h1 className="flex h-8 items-center">
          <Brand />
        </h1>
      ) : (
        <BrandLink />
      )}
      <HeaderActions />
    </header>
  );
}
