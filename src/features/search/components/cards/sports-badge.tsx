"use client";

import Image from "next/image";
import { useState } from "react";

import type { SportsPicture } from "@/features/search/types";
import { cn } from "@/lib/utils";

/** A badge that is all light or all dark gets a background it stands out on. */
const toneClassNames = {
  light: "rounded-md bg-slate-700 p-0.5 dark:bg-transparent dark:p-0",
  dark: "dark:rounded-md dark:bg-slate-200 dark:p-0.5",
};

/** The badge of a team, or the first letter of its name. */
export function SportsBadge({
  badge,
  className,
  name,
  pictures,
}: {
  /** A position in `pictures`. */
  badge?: number;
  className?: string;
  name: string;
  pictures: SportsPicture[];
}) {
  const [isMissing, setIsMissing] = useState(false);
  const picture = badge === undefined ? undefined : pictures[badge];

  return picture && !isMissing ? (
    <Image
      src={picture.address}
      alt=""
      width={48}
      height={48}
      unoptimized
      className={cn(
        "size-5 shrink-0 object-contain",
        picture.tone && toneClassNames[picture.tone],
        className,
      )}
      onError={() => setIsMissing(true)}
    />
  ) : (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-full bg-accent text-[11px] font-medium text-muted-foreground",
        className,
      )}
    >
      {name.charAt(0)}
    </span>
  );
}
