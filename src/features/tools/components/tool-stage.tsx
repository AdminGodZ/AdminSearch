import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The lighter tile that a tool plays on. */
export function ToolStage({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative -mx-2 mt-3 overflow-hidden rounded-2xl bg-raised p-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Six small choices below the stage. */
export function ToolRow({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "-mx-2 mt-2 grid grid-cols-6 gap-1 *:h-8 *:px-0 *:text-[13px] sm:flex sm:*:px-2.5",
        className,
      )}
    >
      {children}
    </div>
  );
}
