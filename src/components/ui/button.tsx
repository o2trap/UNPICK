import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

/*
 * Keys (design-system/unpick/MASTER.md section 4). 44px by default, radius 4, milled edge
 * instead of a soft shadow. Press drops the key 1px and removes the bottom edge (80ms).
 * `signal` is the one orange primary per view; `light` is the off-white key for Download,
 * Browse files and Play.
 */
const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center gap-2 rounded-md border bg-clip-padding text-sm font-medium whitespace-nowrap select-none transition-[background-color,border-color,color,transform,box-shadow] duration-(--dur-press) ease-out active:not-aria-[haspopup]:not-disabled:translate-y-px active:not-disabled:shadow-none disabled:cursor-not-allowed aria-disabled:cursor-not-allowed aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:stroke-[1.75] [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        signal:
          "cta-type border-signal bg-signal text-on-signal shadow-key hover:bg-[color-mix(in_srgb,var(--signal),#fff_10%)] disabled:border-control-edge disabled:bg-panel disabled:text-faint disabled:shadow-none aria-disabled:border-control-edge aria-disabled:bg-panel aria-disabled:text-faint",
        key: "border-control-edge bg-secondary text-foreground shadow-key hover:bg-accent aria-expanded:bg-accent aria-pressed:bg-accent disabled:bg-panel disabled:text-faint disabled:shadow-none",
        light:
          "border-foreground bg-foreground text-background shadow-key hover:bg-[color-mix(in_srgb,var(--foreground),#fff_40%)] disabled:border-control-edge disabled:bg-panel disabled:text-faint disabled:shadow-none",
        outline:
          "border-control-edge bg-transparent text-foreground hover:bg-accent aria-expanded:bg-accent disabled:text-faint",
        ghost:
          "border-transparent bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground disabled:text-faint",
        destructive:
          "border-destructive bg-transparent text-destructive hover:bg-accent disabled:border-control-edge disabled:text-faint",
        link: "h-auto border-transparent px-0 text-foreground underline underline-offset-4 decoration-control-edge hover:decoration-foreground",
      },
      size: {
        default: "h-11 px-4",
        sm: "h-9 px-3 text-[13px]",
        lg: "h-12 px-5 text-[15px]",
        xl: "h-[52px] px-6 text-[15px]",
        icon: "size-11",
        "icon-sm": "size-9",
        "icon-lg": "size-12 [&_svg:not([class*='size-'])]:size-5",
      },
    },
    defaultVariants: {
      variant: "key",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "key",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
