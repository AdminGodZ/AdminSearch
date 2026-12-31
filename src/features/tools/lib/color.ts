/** Red, green and blue from 0 to 255. */
export type Rgb = [red: number, green: number, blue: number];
/** Hue from 0 to 360, the others from 0 to 1. */
export type Hsv = [hue: number, saturation: number, value: number];

export const COLOR_FORMATS = ["hex", "rgb", "hsl", "hsv", "cmyk"] as const;
export type ColorFormat = (typeof COLOR_FORMATS)[number];

function clamp(value: number, max: number) {
  return Math.min(Math.max(value, 0), max);
}

export function rgbToHsv([red, green, blue]: Rgb): Hsv {
  const max = Math.max(red, green, blue);
  const spread = max - Math.min(red, green, blue);
  let hue = 0;
  if (spread) {
    if (max === red) hue = (green - blue) / spread;
    else if (max === green) hue = (blue - red) / spread + 2;
    else hue = (red - green) / spread + 4;
  }
  return [((hue + 6) % 6) * 60, max && spread / max, max / 255];
}

export function hsvToRgb([hue, saturation, value]: Hsv): Rgb {
  const channel = (offset: number) => {
    const position = (offset + hue / 60) % 6;
    const drop = clamp(Math.min(position, 4 - position), 1);
    return Math.round(255 * value * (1 - saturation * drop));
  };
  return [channel(5), channel(3), channel(1)];
}

function hslToHsv(hue: number, saturation: number, lightness: number): Hsv {
  const value = lightness + saturation * Math.min(lightness, 1 - lightness);
  return [hue, value && 2 * (1 - lightness / value), value];
}

function percent(value: number) {
  return `${Math.round(value * 100)}%`;
}

export function formatColor(color: Hsv, format: ColorFormat) {
  const [hue, saturation, value] = color;
  const rgb = hsvToRgb(color);
  // 360 degrees are the same as none.
  const degrees = Math.round(hue) % 360;

  switch (format) {
    case "hex":
      return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    case "rgb":
      return `rgb(${rgb.join(", ")})`;
    case "hsl": {
      const lightness = value * (1 - saturation / 2);
      const range = Math.min(lightness, 1 - lightness);
      return `hsl(${degrees}, ${percent(range && (value - lightness) / range)}, ${percent(lightness)})`;
    }
    case "hsv":
      return `hsv(${degrees}, ${percent(saturation)}, ${percent(value)})`;
    case "cmyk": {
      const max = Math.max(...rgb);
      const inks = rgb.map((channel) => percent(max && 1 - channel / max));
      return `cmyk(${inks.join(", ")}, ${percent(1 - max / 255)})`;
    }
  }
}

function parseHex(text: string): Rgb | undefined {
  const digits = /^#?((?:[\da-f]{3}){1,2})$/iu.exec(text)?.[1];
  if (!digits) return;
  const channels =
    digits.length === 3
      ? [...digits].map((digit) => digit + digit)
      : (digits.match(/../gu) ?? []);
  return channels.map((channel) => Number.parseInt(channel, 16)) as Rgb;
}

const FUNCTION =
  /^(rgb|hsl|hsv|hsb|cmyk)a?[\s:]*\(?\s*([\d.]+)(?:%|°|deg)?((?:[\s,/]+[\d.]+%?){2,3})\s*\)?$/iu;

/** Reads "#f80", "rgb(255, 136, 0)", "hsl(32 100% 50%)" and the like. */
export function parseColor(text: string): Hsv | undefined {
  const hex = parseHex(text.trim());
  if (hex) return rgbToHsv(hex);

  const match = FUNCTION.exec(text.trim());
  if (!match) return;
  const [, name, first, others] = match;
  const format = name.toLowerCase();
  const values = [first, ...(others.match(/[\d.]+/gu) ?? [])].map(Number);
  if (!values.every(Number.isFinite)) return;
  // A fourth value is how opaque the color is, except for the inks.
  if (format === "cmyk" && values.length < 4) return;

  if (format === "rgb") {
    const [red, green, blue] = values;
    return Math.max(red, green, blue) <= 255
      ? rgbToHsv([red, green, blue].map(Math.round) as Rgb)
      : undefined;
  }
  if (format === "cmyk") {
    if (Math.max(...values) > 100) return;
    const [cyan, magenta, yellow, black] = values.map((ink) => 1 - ink / 100);
    return rgbToHsv(
      [cyan, magenta, yellow].map((ink) =>
        Math.round(255 * ink * black),
      ) as Rgb,
    );
  }
  const [hue, saturation, last] = values;
  if (hue > 360 || saturation > 100 || last > 100) return;
  const toHsv = format === "hsl" ? hslToHsv : (...color: Hsv) => color;
  return toHsv(hue % 360, saturation / 100, last / 100);
}

/** How bright a color looks, from 0 to 1. */
function luminance(rgb: Rgb) {
  const [red, green, blue] = rgb.map((channel) => {
    const part = channel / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Whether black is easier to read on a color than white. */
export function isBright(color: Hsv) {
  return luminance(hsvToRgb(color)) > 0.179;
}

const LIGHTNESS_STEPS = [0.94, 0.84, 0.72, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1];

/** The same hue from light to dark. */
export function shadesOf([hue, saturation, value]: Hsv): Hsv[] {
  const lightness = value * (1 - saturation / 2);
  const range = Math.min(lightness, 1 - lightness);
  const strength = range && (value - lightness) / range;
  return LIGHTNESS_STEPS.map((step) => hslToHsv(hue, strength, step));
}
