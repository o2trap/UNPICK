"use client"

import * as React from "react"
import { cn } from "cn"
import { Slider as SliderPrimitive } from "radix-ui"

/*
 * Fader: 2px track, off-white fill to the value (orange is reserved for live/armed state), 12x20 off-white cap with a dark centre line,
 * 44px hit area. Pass `valueLabel` to show a short mono readout (up to 4 characters) right beside it.
 */
function Slider({
  className,
  defaultValue,
  value,
  min = 0,
  max = 100,
  valueLabel,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledby,
  "aria-valuetext": ariaValuetext,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & {
  /** Mono readout rendered after the fader (e.g. "-3.0 dB"). */
  valueLabel?: React.ReactNode
  /** Spoken value for the thumb; defaults to `valueLabel` when that is a string. */
  "aria-valuetext"?: string
}) {
  // The focusable role=slider element is the Thumb, so the accessible name and value text
  // belong there, not on the Root wrapper.
  const valueText =
    ariaValuetext ?? (typeof valueLabel === "string" || typeof valueLabel === "number" ? String(valueLabel) : undefined)
  const _values = React.useMemo(
    () =>
      Array.isArray(value)
        ? value
        : Array.isArray(defaultValue)
          ? defaultValue
          : [min, max],
    [value, defaultValue, min, max]
  )

  const root = (
    <SliderPrimitive.Root
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      className={cn(
        "group/slider relative flex min-h-11 w-full touch-none items-center select-none data-disabled:cursor-not-allowed data-vertical:h-full data-vertical:min-h-40 data-vertical:w-11 data-vertical:flex-col",
        className
      )}
      {...props}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        className="relative grow overflow-hidden bg-border data-horizontal:h-0.5 data-horizontal:w-full data-vertical:h-full data-vertical:w-0.5"
      >
        <SliderPrimitive.Range
          data-slot="slider-range"
          className="absolute bg-foreground/70 select-none data-horizontal:h-full data-vertical:w-full group-data-disabled/slider:bg-faint"
        />
      </SliderPrimitive.Track>
      {Array.from({ length: _values.length }, (_, index) => (
        <SliderPrimitive.Thumb
          data-slot="slider-thumb"
          key={index}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledby}
          aria-valuetext={valueText}
          className="relative block h-5 w-3 shrink-0 rounded-sm border border-background bg-foreground shadow-key select-none before:absolute before:inset-x-0.5 before:top-1/2 before:h-px before:-translate-y-1/2 before:bg-background after:absolute after:-inset-x-4 after:-inset-y-3 data-disabled:bg-faint"
        />
      ))}
    </SliderPrimitive.Root>
  )

  if (valueLabel === undefined) return root
  return (
    <div className="flex w-full items-center gap-2">
      {root}
      <span className="w-[4ch] shrink-0 text-right font-mono text-[13px] text-muted-foreground tabular-nums slashed-zero">
        {valueLabel}
      </span>
    </div>
  )
}

export { Slider }
