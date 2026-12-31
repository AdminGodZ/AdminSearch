import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full text-sm font-medium whitespace-nowrap transition-[background-color,color,scale] duration-150 ease-out select-none active:scale-[0.96] aria-disabled:cursor-default aria-disabled:active:scale-100 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        solid:
          "bg-primary text-primary-foreground [--focus-fill:var(--brand)] hover:bg-primary/88",
        quiet: "bg-muted text-foreground hover:bg-accent",
        ghost: "text-muted-foreground hover:bg-hover hover:text-foreground",
      },
      size: {
        default: "h-10 px-5",
        icon: "size-10",
      },
    },
    defaultVariants: {
      variant: "quiet",
      size: "default",
    },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button };
