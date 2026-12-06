import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

/*
 * 8px status LED. Decorative (aria-hidden): always pair it with visible text or an ARIA
 * state (aria-checked / aria-pressed) so colour is never the only signal.
 */
const ledVariants = cva("inline-block size-2 shrink-0 rounded-full", {
  variants: {
    tone: {
      signal: "",
      ok: "",
      destructive: "",
      foreground: "",
    },
    on: {
      true: "shadow-[inset_0_1px_0_rgb(255_255_255/0.35)]",
      false: "bg-led-off",
    },
  },
  compoundVariants: [
    { tone: "signal", on: true, className: "bg-signal" },
    { tone: "ok", on: true, className: "bg-ok" },
    { tone: "destructive", on: true, className: "bg-destructive" },
    { tone: "foreground", on: true, className: "bg-foreground" },
  ],
  defaultVariants: { tone: "signal", on: true },
})

function Led({
  className,
  tone,
  on,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof ledVariants>) {
  return (
    <span
      aria-hidden="true"
      data-slot="led"
      data-on={on === false ? undefined : ""}
      className={cn(ledVariants({ tone, on }), className)}
      {...props}
    />
  )
}

export { Led, ledVariants }
