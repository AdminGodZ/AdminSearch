/** Whether the reader has asked their computer for less movement. */
export function isMotionReduced() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
