"use client";
import { useId } from "react";
import { INSTRUMENTS, type Instrument } from "@/types/separation";
import { INSTRUMENT_LABELS, coveredBy, formatDownloadSize, removesEverything, resolveSelection } from "@/lib/instrument-labels";
import { downloadBytesFor, STEM_MODELS } from "@/lib/separation/model-config";
import { Led } from "@/components/ui/led";
import { cn } from "@/lib/utils";

/** Short caveat printed on the key; the full note stays available to screen readers. */
const KEY_NOTES: Partial<Record<Instrument, string>> = {
  guitar: "Expect some bleed",
  piano: "Expect bleed and artefacts",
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
  /** id of an existing visible heading that names the group. Without it the picker renders its own. */
  labelledBy?: string;
  /** Render the Select all / Clear keys above the group (off when the caller puts them in a module header). */
  showActions?: boolean;
}

const textKey =
  "inline-flex min-h-11 cursor-pointer items-center rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-colors duration-(--dur-press) hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent";

/** "Select all · Clear" text keys for the parts module header. */
export function InstrumentPickerActions({ selected, onChange, disabled = false }: Pick<InstrumentPickerProps, "selected" | "onChange" | "disabled">) {
  const none = selected.length === 0;
  const all = removesEverything(selected);
  return (
    <div className="flex items-center">
      <button type="button" onClick={() => onChange([...INSTRUMENTS])} disabled={disabled || all} className={textKey}>
        Select all
      </button>
      <button type="button" onClick={() => onChange([])} disabled={disabled || none} className={textKey}>
        Clear
      </button>
    </div>
  );
}

/**
 * Explicit choice of what to remove: six latching keys, each a native button with
 * role="checkbox", so Tab moves between keys and Space/Enter toggles. Nothing is chosen by
 * default; the caller owns the selection and should start it empty.
 *
 * Armed state is carried by aria-checked, the lit LED and the orange top edge together (never
 * colour alone).
 *
 * Overlap: "Other" already contains guitar and piano, so while it is selected their keys show
 * "Included in Other" (checked, but not separately toggleable) and the selection never holds
 * them alongside it (resolveSelection), so no part is removed twice.
 */
export function InstrumentPicker({ selected, onChange, disabled = false, cached, sizes, processed = [], labelledBy, showActions = true }: InstrumentPickerProps) {
  const ownHeadingId = useId();
  const headingId = labelledBy ?? ownHeadingId;
  const idBase = useId();
  const hintId = useId();
  const chosen = new Set(selected);
  const done = new Set(processed);
  const none = chosen.size === 0;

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
      {!labelledBy && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span id={ownHeadingId} className="engraved text-muted-foreground">
            Parts to remove
          </span>
          {showActions && (
            <div className="ml-auto">
              <InstrumentPickerActions selected={selected} onChange={onChange} disabled={disabled} />
            </div>
          )}
        </div>
      )}

      <div role="group" aria-labelledby={headingId} aria-describedby={hintId} className="grid grid-cols-2 content-start gap-2 sm:grid-cols-3">
        {INSTRUMENTS.map((id) => {
          const info = INSTRUMENT_LABELS[id];
          const cover = coveredBy(id, selected);
          const included = !!cover;
          const on = chosen.has(id) || included;
          const ready = done.has(id);
          const isCached = cached[id] === true;
          const badge = cover ? `In ${INSTRUMENT_LABELS[cover].label}` : ready ? "Ready" : isCached ? "Cached" : formatDownloadSize(sizes[id]);
          const badgeLong = cover ? `Included in ${INSTRUMENT_LABELS[cover].label}` : ready ? "Already separated" : isCached ? "Model cached on this device" : `${formatDownloadSize(sizes[id])} download`;
          const badgeEl = (
            <span
              aria-hidden="true"
              className={cn(
                "readout ml-auto inline-flex h-5 shrink-0 items-center border px-1.5 text-[11px] leading-none",
                ready || (isCached && !included) ? "border-ok/60 text-ok" : "border-control-edge text-muted-foreground",
              )}
            >
              {badge}
            </span>
          );
          const ids = { desc: `${idBase}-${id}-desc`, note: `${idBase}-${id}-note`, badge: `${idBase}-${id}-badge` };
          return (
            <button
              key={id}
              type="button"
              role="checkbox"
              aria-checked={on}
              aria-label={cover ? `Remove ${info.noun} (included in ${INSTRUMENT_LABELS[cover].noun})` : `Remove ${info.noun}`}
              aria-describedby={`${ids.desc}${info.note ? ` ${ids.note}` : ""} ${ids.badge}`}
              aria-disabled={included || undefined}
              disabled={disabled}
              onClick={() => toggle(id)}
              className={cn(
                "relative flex min-h-16 cursor-pointer flex-col items-start gap-1.5 overflow-hidden rounded-md border p-3 text-left transition-colors duration-(--dur-press) ease-out",
                "before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-transparent",
                "active:not-disabled:translate-y-px disabled:cursor-not-allowed disabled:text-faint",
                included
                  ? "cursor-default border-dashed border-control-edge bg-panel"
                  : on
                    ? "border-control-edge bg-secondary shadow-key before:bg-signal"
                    : "border-control-edge bg-panel shadow-key hover:bg-accent",
              )}
            >
              <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1.5">
                <Led tone={included ? "foreground" : "signal"} on={on} />
                <span className={cn("engraved text-[12px] leading-4", on ? "text-foreground" : "text-muted-foreground")}>{info.label}</span>
                {badgeEl}
              </span>
              <span id={ids.desc} className="sr-only">
                {info.description}
              </span>
              {info.note && (
                <>
                  <span aria-hidden="true" className="text-[12px] leading-4 text-muted-foreground">
                    {KEY_NOTES[id]}
                  </span>
                  <span id={ids.note} className="sr-only">
                    {info.note}
                  </span>
                </>
              )}
              <span id={ids.badge} className="sr-only">
                {badgeLong}
              </span>
            </button>
          );
        })}
      </div>

      {/* With nothing picked the single hint lives under the process key (ProcessingPanel). */}
      <p id={hintId} aria-live="polite" className={cn("text-[13px] leading-[18px] text-muted-foreground", none && "sr-only")}>
        {none
          ? "Pick at least one part to take out."
          : `${
              downloadBytes > 0
                ? `${formatDownloadSize(downloadBytes)} of models to download. You only download them once; they stay on this device. Each model runs in turn.`
                : "Every model you picked is already on this device, so nothing downloads."
            }${wantsSixSource ? " Guitar and piano share one model, so separating one also gets you the other." : ""}${
              chosen.has("other") ? " Other already contains guitar and piano." : ""
            }`}
      </p>
    </div>
  );
}
