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
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full border bg-white text-[#666666] dark:border-transparent">
      {!src || failed ? (
        <Globe className="size-4" strokeWidth={1.75} />
      ) : (
        <Image
          src={src}
          alt=""
          width={18}
          height={18}
          unoptimized
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="size-4.5 object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}
