"use client"

import * as React from "react"
import { cn } from "cn"
import { Progress as ProgressPrimitive } from "radix-ui"

const SEGMENTS = 40

/*
 * 40-segment LED meter in a well. Segments step on (no shimmer, no stripes).
 * Keeps role=progressbar and aria-valuenow from Radix.
 */
function Progress({
  className,
  value,
  segments = SEGMENTS,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root> & { segments?: number }) {
  const pct = Math.max(0, Math.min(100, value || 0))
  const lit = Math.round((pct / 100) * segments)
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={value}
      className={cn(
        "relative flex h-4 w-full items-stretch gap-[2px] overflow-hidden rounded-sm bg-well p-[3px] shadow-well",
        className
      )}
      {...props}
    >
      {Array.from({ length: segments }, (_, i) => (
        <span
          key={i}
          aria-hidden="true"
          data-lit={i < lit ? "" : undefined}
          className="min-w-0 flex-1 bg-accent data-lit:bg-signal"
        />
      ))}
      <ProgressPrimitive.Indicator data-slot="progress-indicator" className="sr-only" />
    </ProgressPrimitive.Root>
  )
}

export { Progress }
