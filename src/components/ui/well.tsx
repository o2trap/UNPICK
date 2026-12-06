import * as React from "react"
import { cn } from "cn"

/* Inset screen: waveform, BPM readout, filename, meter, dropzone. */
function Well({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="well"
      className={cn("rounded-md bg-well shadow-well", className)}
      {...props}
    />
  )
}

export { Well }
