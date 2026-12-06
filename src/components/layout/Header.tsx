"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Logo } from "./Logo";
import { cn } from "@/lib/utils";
import { Led } from "@/components/ui/led";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";

const NAV = [
  { href: "/", label: "Studio" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/formats", label: "Formats" },
  { href: "/settings", label: "Settings" },
];

/**
 * Status readout: an ok LED plus "LOCAL · NO UPLOAD". Replaces the old shield pill. Links to
 * the privacy section of the manual. `compact` hides the text visually (kept for screen readers).
 */
export function LocalBadge({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <Link
      href="/how-it-works#privacy"
      className={cn(
        "inline-flex min-h-11 items-center gap-2 rounded-sm font-mono text-[12px] tracking-[0.04em] text-muted-foreground transition-colors duration-(--dur-ui) hover:text-foreground",
        compact ? "min-w-11 justify-center px-0" : "px-2",
        className,
      )}
      title="All audio processing happens on this device. Nothing is uploaded."
    >
      <Led tone="ok" />
      <span className={cn(compact && "sr-only")}>
        LOCAL <span aria-hidden="true">·</span> NO UPLOAD
      </span>
    </Link>
  );
}

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);
}

export function Header() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const menuKey = useRef<HTMLButtonElement>(null);
  // Closing from inside the sheet (Escape, scrim) unmounts the focused link, so hand focus back
  // to the menu key instead of letting it fall to <body>.
  const closeToKey = () => {
    setOpen(false);
    menuKey.current?.focus();
  };

  // Close the mobile sheet with Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuKey.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background">
      <div className="page-container flex h-14 items-center gap-6">
        <Link href="/" className="-mx-1 inline-flex min-h-11 items-center rounded-sm px-1" aria-label="unpick home">
          <Logo />
        </Link>
        <nav aria-label="Main" className="hidden h-full md:block">
          <ul className="flex h-full items-stretch gap-1">
            {NAV.map((n) => {
              const active = isActive(path, n.href);
              return (
                <li key={n.href} className="flex">
                  <Link
                    href={n.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative inline-flex items-center px-3 text-sm font-medium text-muted-foreground transition-colors duration-(--dur-ui) hover:text-foreground",
                      "after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:bg-transparent",
                      active && "text-foreground after:bg-signal",
                    )}
                  >
                    {n.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <InstallPrompt variant="button" />
          <LocalBadge className="hidden sm:inline-flex" />
          <LocalBadge compact className="sm:hidden" />
          {/* A text key, not a ≡ glyph: the logo is a stack of bars, so an icon here read as two menus. */}
          <button
            ref={menuKey}
            type="button"
            className="engraved inline-flex h-11 min-w-16 cursor-pointer items-center justify-center rounded-md border border-control-edge bg-secondary px-3 text-foreground shadow-key transition-colors duration-(--dur-press) hover:bg-accent active:translate-y-px active:shadow-none md:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Close" : "Menu"}
          </button>
        </div>
      </div>
      {open && (
        <>
          <div
            aria-hidden="true"
            className="fixed inset-x-0 top-14 bottom-0 z-30 bg-black/72 md:hidden"
            onClick={closeToKey}
          />
          <nav id="mobile-nav" aria-label="Main" className="absolute inset-x-0 top-full z-40 border-b border-border bg-panel md:hidden">
            <ul className="page-container py-2">
              {NAV.map((n) => {
                const active = isActive(path, n.href);
                return (
                  <li key={n.href} className="border-b border-border last:border-b-0">
                    <Link
                      href={n.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className="flex min-h-12 items-center gap-3 text-[15px] font-medium text-muted-foreground hover:text-foreground aria-[current=page]:text-foreground"
                    >
                      <Led tone="signal" on={active} />
                      {n.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </>
      )}
    </header>
  );
}
