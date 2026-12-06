import * as React from "react"
import { cn } from "cn"

/* Keyboard hint chip: Plex Mono 12px, control-edge box, radius 2. */
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-control-edge px-1.5 font-mono text-[12px] leading-none font-normal text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

export { Kbd }
