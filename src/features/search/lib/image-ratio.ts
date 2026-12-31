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

/** Next to each other, such images are about 120 pixels high in a card. */
const LINE_RATIO = 5.2;
const MIN_IN_LINE = 3;

/** How many of the first images fill a line that is as wide as a card. */
function countForLine(ratios: number[]) {
  let total = 0;
  let count = 0;

  for (const ratio of ratios) {
    const isCloser =
      Math.abs(total + ratio - LINE_RATIO) < Math.abs(total - LINE_RATIO);
    if (count >= MIN_IN_LINE && !isCloser) break;
    total += ratio;
    count += 1;
  }

  return count;
}

/** Splits images into lines that each fill a card; the rest is left out. */
export function splitIntoLines<Image extends { resolution?: string }>(
  images: Image[],
  max: number,
): Image[][] {
  const lines: Image[][] = [];
  let rest = images;

  while (lines.length < max) {
    const count = countForLine(
      rest.map(({ resolution }) => getImageRatio(resolution)),
    );
    // Too few would be blown up to fill a line of their own.
    if (count < MIN_IN_LINE && lines.length) break;
    lines.push(rest.slice(0, count));
    rest = rest.slice(count);
  }

  return lines;
}
