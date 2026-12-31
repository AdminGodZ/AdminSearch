const DEFAULT_RATIO = 4 / 3;
// Panoramas and long infographics would not leave room for anything else.
const MIN_RATIO = 0.6;
const MAX_RATIO = 2.4;

/** Width by height of an image given as "1920 × 1080". */
export function getImageRatio(resolution: string | undefined) {
  const [width, height] = (resolution ?? "").split("×").map(Number);
  const ratio = width / height;

  return Number.isFinite(ratio) && ratio > 0
    ? Math.min(MAX_RATIO, Math.max(MIN_RATIO, Math.round(ratio * 1000) / 1000))
    : DEFAULT_RATIO;
}
