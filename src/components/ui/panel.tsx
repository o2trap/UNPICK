import { cn } from "@/lib/utils";
import type { ComponentProps, ReactNode } from "react";

export function Panel({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("rounded-xl border border-border bg-panel shadow-[0_1px_0_rgb(255_255_255/0.03)_inset]", className)} {...props} />;
}

export function PanelHeader({ title, icon, actions, id }: { title: ReactNode; icon?: ReactNode; actions?: ReactNode; id?: string }) {
  return (
    <div className="flex min-h-12 items-center gap-2 border-b border-border px-4 sm:px-5">
      {icon && <span className="text-muted-foreground [&_svg]:size-4" aria-hidden="true">{icon}</span>}
      <h2 id={id} className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{title}</h2>
      <div className="ml-auto flex items-center gap-2">{actions}</div>
    </div>
  );
}
