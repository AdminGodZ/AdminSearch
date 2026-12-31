"use client";

import { Pipette } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { CopyButton } from "@/features/search/components/copy-button";
import { ToolStage } from "@/features/tools/components/tool-stage";
import {
  COLOR_FORMATS,
  type ColorFormat,
  formatColor,
  type Hsv,
  isBright,
  parseColor,
  shadesOf,
} from "@/features/tools/lib/color";
import { cn } from "@/lib/utils";

/** The orange of the bird in the logo. */
const DEFAULT_COLOR: Hsv = [19.1, 0.904, 0.776];

declare global {
  interface Window {
    /** Picks a color from anywhere on the screen. Chrome and Edge have it. */
    EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> };
  }
}

type ColorProps = { color: Hsv; onChange: (color: Hsv) => void };

function clamp(value: number) {
  return Math.min(Math.max(value, 0), 1);
}

/** All shades of one hue: more color to the right, more light to the top. */
function ShadeArea({ color, onChange }: ColorProps) {
  const t = useTranslations("Tools");
  const [hue, saturation, value] = color;

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onChange([
      hue,
      clamp((event.clientX - box.left) / box.width),
      1 - clamp((event.clientY - box.top) / box.height),
    ]);
  };
  const handleKey = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowDown: [0, -step],
      ArrowUp: [0, step],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    onChange([hue, clamp(saturation + move[0]), clamp(value + move[1])]);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={t("colorShade")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(saturation * 100)}
      aria-valuetext={t("colorShadeValue", {
        saturation: Math.round(saturation * 100),
        brightness: Math.round(value * 100),
      })}
      onKeyDown={handleKey}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        pick(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event);
      }}
      className="relative h-44 cursor-crosshair touch-none rounded-xl key-focus:[&>[data-thumb]]:size-8"
      style={{
        backgroundColor: `hsl(${hue.toFixed(1)} 100% 50%)`,
        backgroundImage:
          "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)",
      }}
    >
      <span
        aria-hidden="true"
        data-thumb=""
        className={cn(
          "pointer-events-none absolute size-4 -translate-1/2 rounded-full shadow-raised transition-[width,height] duration-150",
          isBright(color) ? "bg-black" : "bg-white",
        )}
        style={{
          left: `${(saturation * 100).toFixed(1)}%`,
          top: `${((1 - value) * 100).toFixed(1)}%`,
        }}
      />
    </div>
  );
}

function HueSlider({ color, onChange }: ColorProps) {
  const t = useTranslations("Tools");
  const [hue, saturation, value] = color;

  return (
    <span className="relative h-10 flex-1 has-key-focus:[&_[data-thumb]]:h-10 has-key-focus:[&_[data-thumb]]:w-3.5">
      <input
        type="range"
        min={0}
        max={359}
        value={Math.round(hue)}
        aria-label={t("colorHue")}
        onChange={(event) =>
          onChange([Number(event.target.value), saturation, value])
        }
        className="absolute inset-0 z-10 size-full cursor-pointer opacity-0"
      />
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-1/2 h-4 -translate-y-1/2 rounded-lg"
        style={{
          backgroundImage:
            "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)",
        }}
      />
      <span className="absolute inset-x-3 inset-y-0">
        <span
          aria-hidden="true"
          data-thumb=""
          className="pointer-events-none absolute top-1/2 h-7 w-2 -translate-1/2 rounded-sm bg-foreground transition-[width,height] duration-150"
          style={{ left: `${((hue / 359) * 100).toFixed(1)}%` }}
        />
      </span>
    </span>
  );
}

function ValueField({
  color,
  format,
  onChange,
}: ColorProps & { format: ColorFormat }) {
  const t = useTranslations("Tools");
  const [draft, setDraft] = useState<string>();
  const text = formatColor(color, format);

  return (
    <li className="flex items-center rounded-xl transition-colors focus-within:bg-focus hover:bg-hover focus-within:hover:bg-focus">
      <input
        aria-label={t("colorValue", { format })}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? text}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setDraft(event.target.value);
          const typed = parseColor(event.target.value);
          if (typed) onChange(typed);
        }}
        onBlur={() => setDraft(undefined)}
        className={cn(
          "h-9 min-w-0 flex-1 bg-transparent pl-3 tabular-nums outline-hidden",
          format === "hex" ? "text-xl tracking-[-0.011em]" : "text-sm",
        )}
      />
      <CopyButton
        label={t("colorCopy", { value: text })}
        text={text}
        className="size-9"
      />
    </li>
  );
}

export default function ColorTool({ color: start }: { color?: Hsv }) {
  const t = useTranslations("Tools");
  const [color, setColor] = useState(start ?? DEFAULT_COLOR);
  const [hasEyeDropper, setHasEyeDropper] = useState(false);

  useEffect(() => setHasEyeDropper(Boolean(window.EyeDropper)), []);

  const pickFromScreen = async () => {
    if (!window.EyeDropper) return;
    try {
      const { sRGBHex } = await new window.EyeDropper().open();
      const picked = parseColor(sRGBHex);
      if (picked) setColor(picked);
    } catch {
      // Left with Escape.
    }
  };

  return (
    <>
      <ToolStage className="grid gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,15.5rem)]">
        <div>
          <ShadeArea color={color} onChange={setColor} />
          <div className="mt-2 flex items-center gap-3">
            <span
              aria-hidden="true"
              className="size-10 shrink-0 rounded-xl"
              style={{ backgroundColor: formatColor(color, "hex") }}
            />
            <HueSlider color={color} onChange={setColor} />
            {hasEyeDropper ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("colorPickScreen")}
                title={t("colorPickScreen")}
                onClick={pickFromScreen}
              >
                <Pipette className="size-4.5" strokeWidth={1.75} />
              </Button>
            ) : null}
          </div>
        </div>
        <ul className="self-center">
          {COLOR_FORMATS.map((format) => (
            <ValueField
              key={format}
              color={color}
              format={format}
              onChange={setColor}
            />
          ))}
        </ul>
      </ToolStage>
      <ul
        aria-label={t("colorShades")}
        className="-mx-2 mt-2 flex h-9 overflow-hidden rounded-xl"
      >
        {shadesOf(color).map((shade, index) => {
          const hex = formatColor(shade, "hex");
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: The steps from light to dark stay the same.
            <li key={index} className="flex-1">
              <button
                type="button"
                aria-label={hex}
                title={hex}
                onClick={() => setColor(shade)}
                className="block size-full cursor-pointer key-focus:scale-y-60"
                style={{ backgroundColor: hex }}
              />
            </li>
          );
        })}
      </ul>
    </>
  );
}
