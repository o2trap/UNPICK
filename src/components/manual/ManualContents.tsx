"use client";
import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ManualEntry {
  id: string;
  num: string;
  title: string;
}

/** Tracks which section heading was last scrolled past the header. */
function useActiveSection(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  const key = ids.join("|");
  useEffect(() => {
    const els = key
      .split("|")
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const visible = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) visible.set(e.target.id, e.isIntersecting);
        const first = els.find((el) => visible.get(el.id));
        if (first) setActive(first.id);
      },
      // The band just under the 56px header: a section is "current" once its top reaches it.
      { rootMargin: "-72px 0px -55% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [key]);
  return active;
}

function Entries({ sections, active, onPick }: { sections: ManualEntry[]; active: string | null; onPick?: () => void }) {
  return (
    <ol className="space-y-0.5">
      {sections.map((s) => {
        const on = s.id === active;
        return (
          <li key={s.id}>
            <a
              href={`#${s.id}`}
              onClick={onPick}
              aria-current={on ? "location" : undefined}
              className={cn(
                "group flex min-h-11 items-center gap-3 rounded-sm text-[14px] leading-5 transition-colors duration-(--dur-ui)",
                on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="readout w-7 shrink-0 text-[12px] text-signal">{s.num}</span>
              <span className={cn("underline-offset-4", on && "underline decoration-signal decoration-2")}>{s.title}</span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}

export function ManualContents({ sections, variant }: { sections: ManualEntry[]; variant: "sidebar" | "disclosure" }) {
  const active = useActiveSection(sections.map((s) => s.id));
  const [open, setOpen] = useState(false);

  if (variant === "sidebar") {
    return (
      <nav aria-label="Contents" className="sticky top-[88px] pr-4">
        <p className="engraved mb-3 text-muted-foreground">Contents</p>
        <Entries sections={sections} active={active} />
      </nav>
    );
  }

  return (
    <details
      className="group border-b border-border"
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-1 [&::-webkit-details-marker]:hidden">
        <span className="engraved text-muted-foreground">On this page</span>
        <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" strokeWidth={1.75} aria-hidden="true" />
      </summary>
      <nav aria-label="On this page" className="pb-3">
        <Entries sections={sections} active={active} onPick={() => setOpen(false)} />
      </nav>
    </details>
  );
}
