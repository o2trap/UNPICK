"use client"

import * as React from "react"
import { cn } from "cn"
import { Switch as SwitchPrimitive } from "radix-ui"

/*
 * Rectangular slide toggle, 40x22, square thumb, orange when on, with an ON/OFF mono
 * micro-label beside it (aria-hidden: the state is exposed by role=switch + aria-checked).
 * The pseudo-element extends the hit area to 44px.
 */
function Switch({
  className,
  size = "default",
  showState = true,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default"
  /** Show the ON/OFF micro-label to the right of the track. */
  showState?: boolean
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 items-center rounded-[3px] border border-control-edge bg-well p-[2px] transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring after:absolute after:-inset-x-1 after:-inset-y-[11px] aria-invalid:border-destructive data-[size=default]:h-[22px] data-[size=default]:w-10 data-[size=sm]:h-[18px] data-[size=sm]:w-8 data-checked:border-signal data-checked:bg-signal data-disabled:cursor-not-allowed data-disabled:border-border",
        showState && "me-8",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block rounded-sm bg-foreground transition-transform duration-(--dur-ui) ease-out group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 data-checked:bg-on-signal group-data-[size=default]/switch:data-checked:translate-x-[18px] group-data-[size=sm]/switch:data-checked:translate-x-[14px] data-unchecked:translate-x-0 group-data-disabled/switch:bg-faint"
      />
      {showState && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-full ms-2 font-mono text-[10px] leading-none font-medium tracking-[0.08em] text-muted-foreground group-data-checked/switch:text-foreground"
        >
          <span className="group-data-checked/switch:hidden">OFF</span>
          <span className="hidden group-data-checked/switch:inline">ON</span>
        </span>
      )}
    </SwitchPrimitive.Root>
  )
}

export { Switch }
