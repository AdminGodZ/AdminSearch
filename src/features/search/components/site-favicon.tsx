"use client";

import { Globe } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

type SiteFaviconProps = {
  src?: string;
};

export function SiteFavicon({ src }: SiteFaviconProps) {
  const [failed, setFailed] = useState(false);

  return (
    // Many icons are drawn for a white tab, so they keep one in dark mode.
    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#f0f0f0] text-[#555555] dark:bg-white">
      {!src || failed ? (
        <Globe className="size-4" strokeWidth={1.75} />
      ) : (
        <Image
          src={src}
          alt=""
          width={18}
          height={18}
          unoptimized
          // A few hundred bytes each: they come with the text, not after it.
          loading="eager"
          decoding="sync"
          referrerPolicy="no-referrer"
          className="size-4.5 object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}
