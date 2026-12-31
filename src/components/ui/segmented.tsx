"use client";

import { RadioGroup } from "radix-ui";
import { useRef } from "react";

import { useSlidingMarker } from "@/components/ui/use-sliding-marker";
import { cn } from "@/lib/utils";

type SegmentedProps = {
  className?: string;
  label: string;
  onValueChange: (value: string) => void;
  options: Array<{ label: string; value: string }>;
  value: string;
};

/** A choice between a few short options that are all visible at once. */
export function Segmented({
  className,
  label,
  onValueChange,
  options,
  value,
}: SegmentedProps) {
  const groupRef = useRef<HTMLDivElement>(null);
  useSlidingMarker(groupRef, value);

  return (
    <RadioGroup.Root
      ref={groupRef}
      aria-label={label}
      orientation="horizontal"
      value={value}
      onValueChange={onValueChange}
      className={cn(
        "flex w-fit rounded-full bg-raised p-1 transition-colors has-key-focus:bg-focus",
        className,
      )}
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          className="relative h-8 cursor-pointer rounded-full px-3.5 text-[13px] font-medium text-muted-foreground transition-colors [--focus-fill:transparent] hover:text-foreground data-[state=checked]:text-selected-foreground"
        >
          {option.value === value ? (
            <span
              data-marker=""
              className="absolute inset-y-0 left-0 w-full rounded-full bg-selected dark:bg-white/20"
            />
          ) : null}
          <span className="relative">{option.label}</span>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
