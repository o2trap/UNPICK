import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

/*
 * Left rule plus a mono label ("ERROR" / "NOTE"), plain text, no icon tile.
 * Render inside <main> so [role=alert] stays in main.
 */
const alertVariants = cva(
  "group/alert relative grid w-full grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-l bg-transparent py-1 pr-2 pl-3 text-left text-sm has-data-[slot=alert-action]:pr-18",
  {
    variants: {
      variant: {
        default: "border-l-signal text-foreground",
        destructive: "border-l-2 border-l-destructive text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Alert({
  className,
  variant,
  label,
  children,
  ...props
}: React.ComponentProps<"div"> &
  VariantProps<typeof alertVariants> & {
    /** Mono label in the margin. Defaults to ERROR for destructive, NOTE otherwise. Pass null to hide. */
    label?: React.ReactNode
  }) {
  const shown = label === undefined ? (variant === "destructive" ? "ERROR" : "NOTE") : label
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    >
      {shown !== null && (
        <span
          data-slot="alert-label"
          className={cn(
            "row-span-3 pt-px font-mono text-[11px] leading-5 font-medium tracking-[0.08em]",
            variant === "destructive" ? "text-destructive" : "text-signal"
          )}
        >
          {shown}
        </span>
      )}
      {children}
    </div>
  )
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        "col-start-2 font-medium [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "col-start-2 text-sm text-pretty text-muted-foreground [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4",
        className
      )}
      {...props}
    />
  )
}

function AlertAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-action"
      className={cn("absolute top-1 right-1", className)}
      {...props}
    />
  )
}

export { Alert, AlertTitle, AlertDescription, AlertAction }
