import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The surface of everything that answers a search above its results. */
export function CardShell({
  children,
  className,
  labelledBy,
}: {
  children: ReactNode;
  className?: string;
  labelledBy: string;
}) {
  return (
    <section
      aria-labelledby={labelledBy}
      className={cn("rounded-3xl bg-muted px-5 pt-4 pb-4 md:-mx-5", className)}
    >
      {children}
    </section>
  );
}

/** Small print at the end: when that was true, and who says so. */
export function CardFooter({ notes }: { notes: (string | undefined)[] }) {
  return (
    <p className="mt-3 text-xs leading-4 text-pretty text-muted-foreground">
      {notes.filter(Boolean).join(" · ")}
    </p>
  );
}
