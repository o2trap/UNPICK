import { cn } from "@/lib/utils";

/** Wordmark + mark: a waveform whose transient (the drum hit) is struck through. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-7", className)}>
      <defs>
        {/* userSpaceOnUse: vertical lines have a zero-width bounding box */}
        <linearGradient id="dl-g" gradientUnits="userSpaceOnUse" x1="6" y1="8" x2="26" y2="24">
          <stop offset="0" stopColor="#a78bfa" />
          <stop offset="1" stopColor="#60a5fa" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="#16161c" stroke="#2a2a34" />
      <g stroke="url(#dl-g)" strokeWidth="2.2" strokeLinecap="round">
        <line x1="8" y1="13" x2="8" y2="19" />
        <line x1="12" y1="10" x2="12" y2="22" />
        <line x1="20" y1="11" x2="20" y2="21" />
        <line x1="24" y1="14" x2="24" y2="18" />
      </g>
      <line x1="16" y1="6" x2="16" y2="26" stroke="#3a3a46" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="10.5" y1="24.5" x2="21.5" y2="7.5" stroke="#f5f5f7" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="font-semibold tracking-[0.22em] text-[15px] text-foreground">DRUMLESS</span>
    </span>
  );
}
