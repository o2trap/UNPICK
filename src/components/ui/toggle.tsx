"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Toggle as TogglePrimitive } from "radix-ui"

/*
 * Latching key. On state = raised face, foreground text and a lit orange LED (rendered by
 * ToggleGroupItem / callers), never colour alone: aria-pressed / data-state carry the state.
 */
const toggleVariants = cva(
  "group/toggle inline-flex items-center justify-center gap-2 rounded-md border text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors duration-(--dur-press) ease-out hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:text-faint aria-invalid:border-destructive data-[state=on]:bg-secondary data-[state=on]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:stroke-[1.75] [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "border-transparent bg-transparent",
        outline: "border-control-edge bg-transparent",
      },
      size: {
        default: "h-11 min-w-11 px-3",
        sm: "h-9 min-w-9 px-2.5 text-[13px]",
        lg: "h-12 min-w-12 px-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Toggle({
  className,
  variant = "default",
  size = "default",
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> &
  VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
