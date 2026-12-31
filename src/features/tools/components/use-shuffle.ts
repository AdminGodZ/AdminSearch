"use client";

import { useEffect, useState } from "react";

import { isMotionReduced } from "@/features/tools/lib/motion";

const STEP_MS = 60;
const STEPS = 8;

/**
 * Shows a few other values before each new one. `draw` picks them, and nothing
 * is there until the first one was drawn in the browser.
 */
export function useShuffle<Value>(draw: () => Value) {
  const [{ stepsLeft, value }, setState] = useState<{
    stepsLeft: number;
    value?: Value;
  }>({ stepsLeft: 0 });

  useEffect(() => {
    if (!stepsLeft) return;
    const timeout = window.setTimeout(
      () => setState({ stepsLeft: stepsLeft - 1, value: draw() }),
      STEP_MS,
    );
    return () => window.clearTimeout(timeout);
  });

  return {
    value,
    isShuffling: stepsLeft > 0,
    shuffle: () =>
      setState({ stepsLeft: isMotionReduced() ? 0 : STEPS, value: draw() }),
    set: (next: Value | undefined) => setState({ stepsLeft: 0, value: next }),
  };
}
