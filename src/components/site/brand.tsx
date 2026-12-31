import Link from "next/link";

import { cn } from "@/lib/utils";

export function Kestrel({ className }: { className: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 100 100"
      fill="currentColor"
    >
      <path
        fillRule="evenodd"
        d="M3 17H52C78 17 87 28 89 41C96 45 99 57 94 68C88 57 75 56 61 66L41 84 17 60H42L10 38H36Z M53 32 81 39Q77 40 73 44Q64 49 60 39Z"
      />
    </svg>
  );
}

/** The bird and the name, sized by the font size. */
export function Brand({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-[0.32em] text-[19px] leading-none font-semibold tracking-[-0.035em] whitespace-nowrap select-none",
        className,
      )}
    >
      <Kestrel className="size-[1.4em] text-brand" />
      AdminSearch
    </span>
  );
}

export function BrandLink({ className }: { className?: string }) {
  return (
    <Link
      href="/"
      prefetch
      className={cn(
        "inline-flex h-8 items-center rounded-full [--focus-pad:8px]",
        className,
      )}
    >
      <Brand />
    </Link>
  );
}
