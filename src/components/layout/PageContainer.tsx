import { cn } from "@/lib/utils";
import type { ComponentProps } from "react";

/** 1200px container on a 12-column grid with a 16px gutter; page padding 16 / 24. */
export function PageContainer({ className, grid = false, ...props }: ComponentProps<"div"> & { grid?: boolean }) {
  return <div className={cn("page-container", grid && "grid grid-cols-4 gap-4 md:grid-cols-12", className)} {...props} />;
}
