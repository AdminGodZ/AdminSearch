"use client";

import { Switch as SwitchPrimitive } from "radix-ui";
import type * as React from "react";

export function Switch(
  props: React.ComponentProps<typeof SwitchPrimitive.Root>,
) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className="group/switch relative inline-flex h-6.5 w-11 shrink-0 cursor-pointer items-center rounded-full bg-input p-0.5 transition-colors duration-200 [--focus-fill:color-mix(in_srgb,var(--primary)_45%,var(--input))] data-[state=checked]:bg-foreground data-[state=checked]:[--focus-fill:var(--primary)]"
      {...props}
    >
      {/* The thumb stretches towards the other side while it is pressed. */}
      <SwitchPrimitive.Thumb className="block h-5.5 w-5.5 rounded-full bg-white shadow-sm transition-[translate,width] duration-200 ease-out group-active/switch:w-6.5 data-[state=checked]:translate-x-4.5 data-[state=checked]:bg-background group-active/switch:data-[state=checked]:translate-x-3.5" />
    </SwitchPrimitive.Root>
  );
}
