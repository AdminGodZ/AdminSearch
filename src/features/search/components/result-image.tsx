// biome-ignore-all lint/performance/noImgElement: Result images load unbounded third-party URLs directly.
"use client";

import { type ReactNode, useState } from "react";

/** An image can fail before hydration, when nothing listens for the error yet. */
function repeatMissedError(image: HTMLImageElement | null) {
  if (image?.complete && image.naturalWidth === 0) {
    const { src } = image;
    image.src = src;
  }
}

type ResultImageProps = {
  alt: string;
  className?: string;
  /** Shown once none of the sources can be loaded. */
  fallback: ReactNode;
  /** Tried in order. */
  sources: Array<string | undefined>;
};

export function ResultImage({
  alt,
  className,
  fallback,
  sources,
}: ResultImageProps) {
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const source = sources.find(
    (candidate) => candidate && !failedSources.includes(candidate),
  );

  if (!source) {
    return fallback;
  }

  return (
    // Runtime search-result hosts cannot be safely allowlisted for next/image.
    // react-doctor-disable-next-line nextjs-no-img-element
    <img
      ref={repeatMissedError}
      src={source}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
      onError={() => setFailedSources((failed) => [...failed, source])}
    />
  );
}
