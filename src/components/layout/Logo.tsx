import { cn } from "@/lib/utils";

/*
 * unpick mark: four bars, the second one orange and pulled out to the right ("one thread
 * pulled out"). Based on public/icons/icon.svg (scripts/generate-icons.mjs), drawn without
 * the background plate and with token fills so no palette hex lives in TSX. In the header
 * lockup the orange bar overhangs by 30% of a bar so it reads as a part pulled out of the
 * stack, not as a menu glyph.
 * `compact` is the three-bar favicon cut, legible at 16-20px.
 */
export function LogoMark({ className, compact = false }: { className?: string; compact?: boolean }) {
  if (compact) {
    return (
      <svg viewBox="4 5 25 22" aria-hidden="true" className={cn("h-5 w-auto", className)}>
        <rect x="6" y="7" width="17" height="4" rx="1" className="fill-foreground" />
        <rect x="10" y="14" width="17" height="4" rx="1" className="fill-signal" />
        <rect x="6" y="21" width="17" height="4" rx="1" className="fill-foreground" />
      </svg>
    );
  }
  return (
    <svg viewBox="136 156 312 220" aria-hidden="true" className={cn("h-5 w-auto", className)}>
      <rect x="136" y="156" width="240" height="40" rx="6" className="fill-foreground" />
      <rect x="208" y="216" width="240" height="40" rx="6" className="fill-signal" />
      <rect x="136" y="276" width="240" height="40" rx="6" className="fill-foreground" />
      <rect x="136" y="336" width="240" height="40" rx="6" className="fill-foreground" />
    </svg>
  );
}

/*
 * Wordmark: live text, Archivo wdth 112 / 700, lowercase. The tittle of the i is a small
 * orange rectangle (a dotless i plus a positioned span). The visual is aria-hidden and an
 * sr-only "unpick" carries the name, so screen readers never spell out the dotless i.
 */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("wordmark-type inline-block text-[18px] leading-none text-foreground", className)}>
      <span aria-hidden="true">
        unp
        <span className="relative inline-block">
          {"ı"}
          <span className="absolute top-[0.02em] left-[0.07em] h-[0.15em] w-[0.17em] bg-signal" />
        </span>
        ck
      </span>
      <span className="sr-only">unpick</span>
    </span>
  );
}

/** Lockup: mark 20px, 8px gap, wordmark 18px. */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark />
      <Wordmark />
    </span>
  );
}
