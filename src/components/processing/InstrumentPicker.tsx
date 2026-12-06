"use client";
import { useId } from "react";
import type { LucideIcon } from "lucide-react";
import { Check, CircleCheck, Drum, Guitar, HardDriveDownload, Layers, Mic, Piano, Waves } from "lucide-react";
import { INSTRUMENTS, type Instrument } from "@/types/separation";
import { INSTRUMENT_LABELS, coveredBy, formatDownloadSize, removesEverything, resolveSelection } from "@/lib/instrument-labels";
import { downloadBytesFor, STEM_MODELS } from "@/lib/separation/model-config";
import { cn } from "@/lib/utils";

export const INSTRUMENT_ICONS: Record<Instrument, LucideIcon> = {
  drums: Drum,
  bass: Waves,
  vocals: Mic,
  guitar: Guitar,
  piano: Piano,
  other: Layers,
};

export interface InstrumentPickerProps {
  selected: Instrument[];
  onChange(next: Instrument[]): void;
  disabled?: boolean;
  /** Whether each instrument's model is already in the on-device cache. */
  cached: Partial<Record<Instrument, boolean>>;
  /** Model download size per instrument, bytes (guitar and piano share one model). */
  sizes: Record<Instrument, number>;
  /** Stems already computed for the current file at the current quality. */
  processed?: Instrument[];
}

/**
 * Explicit choice of what to remove. Each card is a native button with role="checkbox", so
 * Tab moves between cards and Space/Enter toggles. Nothing is chosen here by default; the caller
 * owns the selection and should start it empty.
 *
 * Overlap: "Other" already contains guitar and piano, so while it is selected their cards show
 * "Included in Other" (checked, but not separately toggleable) and the selection never holds
 * them alongside it (resolveSelection), so no part is removed twice.
 */
export function InstrumentPicker({ selected, onChange, disabled = false, cached, sizes, processed = [] }: InstrumentPickerProps) {
  const headingId = useId();
  const hintId = useId();
  const chosen = new Set(selected);
  const done = new Set(processed);
  const none = chosen.size === 0;
  const all = removesEverything(selected);

  const toggle = (id: Instrument) => {
    if (coveredBy(id, selected)) return; // already removed as part of "other"
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(resolveSelection([...next]));
  };

  // Each model counted once (guitar + piano is one download).
  const downloadBytes = downloadBytesFor(
    resolveSelection(selected).filter((i) => !done.has(i)),
    (m) => m.stems.some((i) => cached[i] === true),
  );
  const wantsSixSource = resolveSelection(selected).some((i) => STEM_MODELS[i].stems.length > 1);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span id={headingId} className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Instruments to remove
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange([...INSTRUMENTS])}
            disabled={disabled || all}
            className="min-h-11 cursor-pointer rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Select all
          </button>
          <span aria-hidden="true" className="text-muted-foreground/40">·</span>
          <button
            type="button"
            onClick={() => onChange([])}
            disabled={disabled || none}
            className="min-h-11 cursor-pointer rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Clear
          </button>
        </div>
      </div>

      <div role="group" aria-labelledby={headingId} aria-describedby={hintId} className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3">
        {INSTRUMENTS.map((id) => {
          const Icon = INSTRUMENT_ICONS[id];
          const info = INSTRUMENT_LABELS[id];
          const cover = coveredBy(id, selected);
          const included = !!cover;
          const on = chosen.has(id) || included;
          const ready = done.has(id);
          const isCached = cached[id] === true;
          const badge = cover
            ? `Included in ${INSTRUMENT_LABELS[cover].label}`
            : ready
              ? "Ready"
              : isCached
                ? "Cached"
                : `${formatDownloadSize(sizes[id])} download`;
          const BadgeIcon = included || ready ? CircleCheck : isCached ? Check : HardDriveDownload;
          return (
            <button
              key={id}
              type="button"
              role="checkbox"
              aria-checked={on}
              aria-label={cover ? `Remove ${info.noun} (included in ${INSTRUMENT_LABELS[cover].noun})` : `Remove ${info.noun}`}
              aria-describedby={`${headingId}-${id}-desc${info.note ? ` ${headingId}-${id}-note` : ""} ${headingId}-${id}-badge`}
              aria-disabled={included || undefined}
              disabled={disabled}
              onClick={() => toggle(id)}
              className={cn(
                "group relative flex min-h-28 cursor-pointer flex-col items-start gap-2 rounded-xl border p-3 text-left transition-colors sm:p-4",
                "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[#8b5cf6]/50",
                "disabled:cursor-not-allowed disabled:opacity-50",
                included
                  ? "cursor-default border-dashed border-[#8b5cf6]/50 bg-[#8b5cf6]/5"
                  : on
                    ? "border-[#8b5cf6] bg-[#8b5cf6]/10 shadow-[0_0_0_1px_rgb(139_92_246/0.35)_inset]"
                    : "border-border bg-background hover:border-muted-foreground/40 hover:bg-accent/40",
              )}
            >
              <span className="flex w-full items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-9 items-center justify-center rounded-lg border [&_svg]:size-[18px]",
                    on ? "border-[#8b5cf6]/50 bg-[#8b5cf6]/20 text-[#c4b5fd]" : "border-border bg-panel text-muted-foreground",
                  )}
                >
                  <Icon />
                </span>
                <span className={cn("text-sm font-semibold", on ? "text-foreground" : "text-foreground/90")}>{info.label}</span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "ml-auto flex size-5 items-center justify-center rounded-md border transition-colors [&_svg]:size-3.5",
                    included
                      ? "border-[#8b5cf6]/50 bg-[#8b5cf6]/30 text-white/80"
                      : on
                        ? "border-[#8b5cf6] bg-[#8b5cf6] text-white"
                        : "border-muted-foreground/40 bg-transparent text-transparent",
                  )}
                >
                  <Check strokeWidth={3} />
                </span>
              </span>
              <span id={`${headingId}-${id}-desc`} className="text-xs leading-snug text-muted-foreground">{info.description}</span>
              {info.note && (
                <span id={`${headingId}-${id}-note`} className="text-[11px] leading-snug text-amber-300/80">{info.note}</span>
              )}
              <span
                id={`${headingId}-${id}-badge`}
                className={cn(
                  "mt-auto inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium [&_svg]:size-3",
                  included
                    ? "border-[#8b5cf6]/30 bg-[#8b5cf6]/10 text-[#c4b5fd]"
                    : ready
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : isCached
                        ? "border-[#3b82f6]/30 bg-[#3b82f6]/10 text-[#93c5fd]"
                        : "border-border bg-panel text-muted-foreground",
                )}
              >
                <BadgeIcon aria-hidden="true" />
                {badge}
              </span>
            </button>
          );
        })}
      </div>

      <p id={hintId} aria-live="polite" className={cn("text-xs leading-relaxed", none ? "text-amber-300/90" : "text-muted-foreground")}>
        {none
          ? "Choose at least one instrument to remove."
          : `${
              downloadBytes > 0
                ? `${formatDownloadSize(downloadBytes)} of models will be downloaded once and kept on this device. Each model is processed in turn.`
                : "All selected models are on this device — no download needed."
            }${wantsSixSource ? " Guitar and piano come from one model, so separating one also prepares the other." : ""}${
              chosen.has("other") ? " Other already includes guitar and piano." : ""
            }`}
      </p>
    </div>
  );
}
