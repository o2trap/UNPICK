import { cn } from "@/lib/utils";
import type { ComponentProps, ReactNode } from "react";

/*
 * Rack module (design-system/unpick/MASTER.md section 4): a <section> faceplate with a
 * 40px header holding a mono rack number, an engraved label and right-aligned actions.
 * No header icons.
 */
export function Panel({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("rounded-lg border border-border bg-panel", className)} {...props} />;
}

export function PanelHeader({
  title,
  index,
  actions,
  id,
  className,
}: {
  title: ReactNode;
  /** Rack number shown before the label, e.g. "01". */
  index?: string;
  actions?: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-10 items-center gap-3 border-b border-border px-4 md:px-5", className)}>
      {index && (
        <span className="font-mono text-[12px] text-faint tabular-nums slashed-zero" aria-hidden="true">
          {index}
        </span>
      )}
      <h2 id={id} className="engraved text-muted-foreground">
        {title}
      </h2>
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}
