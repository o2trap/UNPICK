"use client"

import * as React from "react"
import { type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"

import { toggleVariants } from "@/components/ui/toggle"

/*
 * Segmented selector: joined keys sharing one control-edge border. The active key gets a
 * lit orange LED, foreground text and a raised face; inactive keys are muted with an
 * unlit LED. Pass `led={false}` for icon-only groups.
 */
const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
    orientation?: "horizontal" | "vertical"
    led?: boolean
  }
>({
  size: "default",
  variant: "outline",
  orientation: "horizontal",
  led: true,
})

function ToggleGroup({
  className,
  variant = "outline",
  size,
  orientation = "horizontal",
  led = true,
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> &
  VariantProps<typeof toggleVariants> & {
    orientation?: "horizontal" | "vertical"
    led?: boolean
  }) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-orientation={orientation}
      orientation={orientation}
      className={cn(
        "group/toggle-group inline-flex w-fit flex-row items-stretch overflow-hidden rounded-md border border-control-edge data-vertical:flex-col",
        className
      )}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size, orientation, led }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({
  className,
  children,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> &
  VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)

  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={context.variant || variant}
      data-size={context.size || size}
      className={cn(
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        "shrink-0 rounded-none border-0 focus-visible:z-10 focus-visible:-outline-offset-2 group-data-horizontal/toggle-group:not-first:border-l group-data-horizontal/toggle-group:not-first:border-l-control-edge group-data-vertical/toggle-group:not-first:border-t group-data-vertical/toggle-group:not-first:border-t-control-edge",
        className
      )}
      {...props}
    >
      {context.led && (
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full bg-led-off group-data-[state=on]/toggle:bg-signal"
        />
      )}
      {children}
    </ToggleGroupPrimitive.Item>
  )
}

export { ToggleGroup, ToggleGroupItem }
