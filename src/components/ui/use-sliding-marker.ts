"use client";

import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * Slides the marker of a selected tab or option over from the previous one.
 * The marker sits inside the selected item, so it is in place without
 * JavaScript. Positions are relative to the group, which may have scrolled.
 */
export function useSlidingMarker(
  groupRef: RefObject<HTMLElement | null>,
  selected: string,
) {
  const previousRef = useRef<{ left: number; width: number }>(undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: The marker has moved whenever the selection changed.
  useLayoutEffect(() => {
    const group = groupRef.current;
    const marker = group?.querySelector<HTMLElement>("[data-marker]");

    if (!group || !marker) {
      return;
    }

    const box = marker.getBoundingClientRect();
    const left = box.left - group.getBoundingClientRect().left;
    const previous = previousRef.current;
    previousRef.current = { left, width: box.width };

    if (
      !previous ||
      !box.width ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    // Animating the width instead of a scale keeps rounded corners round.
    marker.animate(
      [
        {
          transform: `translateX(${previous.left - left}px)`,
          width: `${previous.width}px`,
        },
        { transform: "none", width: `${box.width}px` },
      ],
      { duration: 260, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }, [groupRef, selected]);
}
