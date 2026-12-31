// Finds out whether a badge would vanish on a light or on a dark background.
// Google sends white badges for some teams and dark ones for others, without
// a word about it. They are small PNG pictures with see-through parts.

import { inflateSync } from "node:zlib";

import type { PictureTone } from "../../features/search/types.ts";

const SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const MAX_SIDE = 200;
/** Values of a pixel: gray, RGB, palette, gray and alpha, RGB and alpha. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/**
 * How light the backgrounds of a card are, from 0 to 1, and from which
 * contrast on a color stands out there.
 */
const LIGHT_SURFACE = { luminance: 0.95, contrast: 1.7 };
const DARK_SURFACE = { luminance: 0.035, contrast: 2.3 };
/** How much of a badge has to stand out. */
const MIN_VISIBLE = 0.1;

type Png = {
  width: number;
  height: number;
  depth: number;
  kind: number;
  palette?: Buffer;
  /** The opacity of each color in the palette. */
  opacity?: Buffer;
  data: Buffer;
};

function readPng(bytes: Buffer): Png | undefined {
  if (!bytes.subarray(0, 8).equals(SIGNATURE) || bytes.length < 33) {
    return undefined;
  }

  const [depth = 0, kind = 0, , , interlace] = bytes.subarray(24, 29);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const isUsual =
    CHANNELS[kind] && interlace === 0 && (depth === 8 || kind === 3);
  if (!isUsual || Math.max(width, height) > MAX_SIDE) return undefined;

  const parts = new Map<string, Buffer[]>();
  // A chain of chunks: length of the content, name, content, checksum.
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const name = bytes.toString("latin1", at + 4, at + 8);
    const content = bytes.subarray(at + 8, at + 8 + length);
    parts.set(name, [...(parts.get(name) ?? []), content]);
    at += length + 12;
  }

  const lineLength = Math.ceil((width * depth * (CHANNELS[kind] ?? 0)) / 8);

  return {
    width,
    height,
    depth,
    kind,
    palette: parts.get("PLTE")?.[0],
    opacity: parts.get("tRNS")?.[0],
    data: inflateSync(Buffer.concat(parts.get("IDAT") ?? []), {
      maxOutputLength: (lineLength + 1) * height,
    }),
  };
}

/** What a line was predicted from: the pixel to the left, above, or both. */
function predict(filter: number, left: number, above: number, corner: number) {
  if (filter === 1) return left;
  if (filter === 2) return above;
  if (filter === 3) return (left + above) >> 1;
  if (filter !== 4) return 0;

  const toLeft = Math.abs(above - corner);
  const toAbove = Math.abs(left - corner);
  const toCorner = Math.abs(left + above - 2 * corner);
  if (toLeft <= toAbove && toLeft <= toCorner) return left;
  return toAbove <= toCorner ? above : corner;
}

function readLines({ data, depth, height, kind, width }: Png) {
  const channels = CHANNELS[kind] ?? 1;
  const length = Math.ceil((width * depth * channels) / 8);
  const lines: Uint8Array[] = [];

  for (let y = 0; y < height; y += 1) {
    const start = y * (length + 1);
    const filter = data[start] ?? 0;
    const above = lines[y - 1];
    const line = new Uint8Array(length);

    for (let x = 0; x < length; x += 1) {
      line[x] =
        (data[start + 1 + x] ?? 0) +
        predict(
          filter,
          line[x - channels] ?? 0,
          above?.[x] ?? 0,
          above?.[x - channels] ?? 0,
        );
    }

    lines.push(line);
  }

  return lines;
}

function readLuminance(red: number, green: number, blue: number) {
  return (
    0.2126 * (red / 255) ** 2.2 +
    0.7152 * (green / 255) ** 2.2 +
    0.0722 * (blue / 255) ** 2.2
  );
}

/** How light each pixel is that is not see-through. */
function readPixels(png: Png) {
  const { depth, kind, opacity, palette, width } = png;
  const channels = CHANNELS[kind] ?? 1;
  const found: number[] = [];

  for (const line of readLines(png)) {
    for (let x = 0; x < width; x += 1) {
      const at = x * channels;
      let color: ArrayLike<number> = line.subarray(at, at + channels);
      let alpha = kind === 4 ? color[1] : kind === 6 ? color[3] : 255;

      if (kind === 3) {
        const byte = line[(x * depth) >> 3] ?? 0;
        const index =
          (byte >> (8 - depth - ((x * depth) % 8))) & ((1 << depth) - 1);
        color = palette?.subarray(index * 3, index * 3 + 3) ?? [];
        alpha = opacity?.[index] ?? 255;
      }

      const [red = 0, green = red, blue = red] =
        kind === 0 || kind === 4 ? [color[0]] : Array.from(color);
      if ((alpha ?? 0) >= 128) found.push(readLuminance(red, green, blue));
    }
  }

  return found;
}

function isVisible(
  pixels: number[],
  { contrast, luminance }: typeof LIGHT_SURFACE,
) {
  const visible = pixels.filter(
    (pixel) =>
      (Math.max(pixel, luminance) + 0.05) /
        (Math.min(pixel, luminance) + 0.05) >=
      contrast,
  );
  return visible.length >= pixels.length * MIN_VISIBLE;
}

/**
 * "light" for a badge that needs a dark background, "dark" for the reverse.
 * `data` is its "data:" address.
 */
export function readPictureTone(data: string): PictureTone | undefined {
  try {
    const png = readPng(
      Buffer.from(data.slice(data.indexOf(",") + 1), "base64"),
    );
    const pixels = png ? readPixels(png) : [];
    if (!pixels.length) return undefined;
    if (!isVisible(pixels, LIGHT_SURFACE)) return "light";
    return isVisible(pixels, DARK_SURFACE) ? undefined : "dark";
  } catch {
    // A broken picture is shown as it is.
    return undefined;
  }
}
