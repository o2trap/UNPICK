/**
 * Human-facing names for the removable instruments: picker labels, the process-button text,
 * monitor track names and export filename suffixes. Pure (no DOM, no React) so it is safe in
 * workers, SSR and unit tests. Icons live in the UI components, not here.
 */
import { INSTRUMENTS, type Instrument } from "@/types/separation";

export interface InstrumentLabel {
  /** Title-case name, e.g. "Drums". */
  label: string;
  /** Lower-case noun used inside sentences, e.g. "drums". */
  noun: string;
  /** One-line description for the picker card. */
  description: string;
}

export const INSTRUMENT_LABELS: Record<Instrument, InstrumentLabel> = {
  drums: { label: "Drums", noun: "drums", description: "Kick, snare, hi-hats, cymbals and percussion" },
  bass: { label: "Bass", noun: "bass", description: "Bass guitar, synth bass and sub lines" },
  vocals: { label: "Vocals", noun: "vocals", description: "Lead and backing vocals (karaoke)" },
  other: { label: "Other", noun: "other", description: "Guitars, keys, synths, everything else" },
};

/** Dedupe, drop unknown values and sort into canonical INSTRUMENTS order. */
export function sortInstruments(list: readonly Instrument[]): Instrument[] {
  const set = new Set(list);
  return INSTRUMENTS.filter((i) => set.has(i));
}

/** "drums", "drums + bass", "drums + bass + vocals". */
function joinNouns(list: readonly Instrument[]): string {
  return sortInstruments(list).map((i) => INSTRUMENT_LABELS[i].noun).join(" + ");
}

/**
 * Text for the main process button.
 * [] → "SELECT INSTRUMENTS", [drums] → "REMOVE DRUMS", [drums,bass] → "REMOVE DRUMS + BASS",
 * 3+ → "REMOVE 3 INSTRUMENTS", all four → "REMOVE ALL 4 INSTRUMENTS".
 */
export function removeButtonLabel(selected: readonly Instrument[]): string {
  const list = sortInstruments(selected);
  if (list.length === 0) return "SELECT INSTRUMENTS";
  if (list.length <= 2) return `REMOVE ${joinNouns(list).toUpperCase()}`;
  if (list.length === INSTRUMENTS.length) return `REMOVE ALL ${list.length} INSTRUMENTS`;
  return `REMOVE ${list.length} INSTRUMENTS`;
}

/**
 * Filename suffix for exports of the processed mix (no extension, no leading separator).
 * [drums] → "drumless", [bass] → "no-bass", [vocals] → "no-vocals", [drums,bass] → "no-drums-bass".
 * An empty list (nothing removed) → "original".
 */
export function exportBaseSuffix(removed: readonly Instrument[]): string {
  const list = sortInstruments(removed);
  if (list.length === 0) return "original";
  if (list.length === 1 && list[0] === "drums") return "drumless";
  return `no-${list.join("-")}`;
}

/** Filename suffix for exporting the removed parts themselves: "drums-only", "bass-vocals-only". */
export function removedPartsSuffix(removed: readonly Instrument[]): string {
  const list = sortInstruments(removed);
  if (list.length === 0) return "removed";
  return `${list.join("-")}-only`;
}

/**
 * Export filename suffix (no extension) for a rendered track.
 * result → exportBaseSuffix ("drumless", "no-bass"); removed → the instrument for one
 * ("drums"), otherwise "removed-drums-bass"; original → "original". `click` appends "-click".
 */
export function exportFileSuffix(track: "result" | "removed" | "original", removed: readonly Instrument[], click = false): string {
  const list = sortInstruments(removed);
  const base =
    track === "original" ? "original" : track === "result" ? exportBaseSuffix(list) : list.length === 1 ? list[0] : `removed-${list.join("-") || "parts"}`;
  return click ? `${base}-click` : base;
}

export interface TrackNames {
  original: string;
  /** The mix with the selected instruments removed. */
  processed: string;
  /** The removed instruments on their own. */
  removed: string;
}

/**
 * Names for the monitor / A-B switch.
 * [drums] → { "Original", "Drumless", "Drums only" }
 * [bass] → { "Original", "Without bass", "Bass only" }
 * [drums,bass] → { "Original", "Without drums + bass", "Drums + bass only" }
 * 3+ → { "Original", "Without 3 instruments", "Removed parts" }
 */
export function trackNames(removed: readonly Instrument[]): TrackNames {
  const list = sortInstruments(removed);
  if (list.length === 0) return { original: "Original", processed: "Processed", removed: "Removed parts" };
  if (list.length === 1 && list[0] === "drums") return { original: "Original", processed: "Drumless", removed: "Drums only" };
  if (list.length <= 2) {
    const nouns = joinNouns(list);
    return { original: "Original", processed: `Without ${nouns}`, removed: `${nouns[0].toUpperCase()}${nouns.slice(1)} only` };
  }
  return { original: "Original", processed: `Without ${list.length} instruments`, removed: "Removed parts" };
}

/** Rounded megabytes for a download badge: 90_400_000 → "90 MB". */
export function formatDownloadSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "Download";
  const mb = bytes / 1_000_000;
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}
