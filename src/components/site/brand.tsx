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

export function BrandLink({ className }: { className?: string }) {
  return (
    <Link
      href="/"
      className={cn(
        "inline-flex h-12 shrink-0 items-center gap-1.5 text-lg leading-none font-semibold tracking-tight text-foreground select-none min-[375px]:text-xl sm:h-14 sm:text-[21px] dark:text-white",
        className,
      )}
    >
      <Kestrel className="size-10 min-[360px]:size-[1.5em]" />
      <span className="max-[360px]:sr-only">AdminSearch</span>
    </Link>
  );
}
