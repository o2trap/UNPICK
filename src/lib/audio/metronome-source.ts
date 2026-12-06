/**
 * Which audio the metronome follows: the full mix (default) or one separated stem. Each source's
 * tempo/beat detection is cached for the current song, so switching back and forth is instant
 * and "Reset to detected" returns to the detection of the source in use. Pure (no DOM, no React):
 * StudioProvider owns the state and the analysis jobs, MetronomeControls renders the choices.
 *
 * The instrument list comes from INSTRUMENTS / INSTRUMENT_LABELS, so instruments added there
 * (more stem models) show up here without changes.
 */
import { INSTRUMENTS, type Instrument, type StemSet } from "@/types/separation";
import type { BeatGrid, TempoStatus } from "@/types/tempo";
import { INSTRUMENT_LABELS } from "@/lib/instrument-labels";

export type FollowSource = "mix" | Instrument;

export interface FollowState {
  /** The source whose detection the current grid came from (or would, once one exists). */
  source: FollowSource;
  /**
   * A source the user picked whose detection is still running. The grid in use stays the
   * current source's until it finishes; then the pick becomes `source` (or is dropped when that
   * audio has no steady beat).
   */
  pending: FollowSource | null;
  /** Detection per source for this song. A missing entry: not analysed (or the run was cancelled). */
  results: Partial<Record<FollowSource, TempoStatus>>;
}

export const INITIAL_FOLLOW: FollowState = { source: "mix", pending: null, results: {} };

export const sourceLabel = (s: FollowSource): string => (s === "mix" ? "Full mix" : INSTRUMENT_LABELS[s].label);
export const sourceNoun = (s: FollowSource): string => (s === "mix" ? "full mix" : INSTRUMENT_LABELS[s].noun);

/** Detection status of the source in use: what the tempo readout and Reset work from. */
export function activeStatus(s: FollowState): TempoStatus {
  return s.results[s.source] ?? { state: "idle" };
}

/** True when picking `source` needs a detection run (nothing cached and none running). */
export function needsAnalysis(s: FollowState, source: FollowSource): boolean {
  return !s.results[source];
}

/**
 * Result of a state change: the next state, and the grid to put in use, if the change switched
 * the metronome to a source with a detected grid (null: keep the grid as it is).
 */
export interface FollowStep {
  state: FollowState;
  grid: BeatGrid | null;
}

/** The user picks a source. A cached detection is used at once; otherwise the pick waits. */
export function selectSource(s: FollowState, source: FollowSource): FollowStep {
  if (source === s.source) return { state: s.pending === null ? s : { ...s, pending: null }, grid: null };
  const r = s.results[source];
  if (r?.state === "ready") return { state: { ...s, source, pending: null }, grid: r.detected };
  // An earlier run found no beat in this audio: re-running would find none again.
  if (r?.state === "error") return { state: s.pending === null ? s : { ...s, pending: null }, grid: null };
  return { state: { ...s, pending: source }, grid: null };
}

export function analysisStarted(s: FollowState, source: FollowSource): FollowState {
  return { ...s, results: { ...s.results, [source]: { state: "analysing" } } };
}

export function noBeatMessage(source: FollowSource): string {
  return source === "mix" ? "No steady beat was found in this audio." : `No steady beat was found in the ${sourceNoun(source)}.`;
}

/**
 * A detection finished. `detected` null means the audio has no steady beat. The grid is put in use
 * when it belongs to the source in use (with no other pick waiting) or to the waiting pick.
 */
export function analysisDone(s: FollowState, source: FollowSource, detected: BeatGrid | null): FollowStep {
  const status: TempoStatus = detected ? { state: "ready", detected } : { state: "error", message: noBeatMessage(source) };
  const results = { ...s.results, [source]: status };
  if (s.pending === source) {
    return detected ? { state: { source, pending: null, results }, grid: detected } : { state: { ...s, pending: null, results }, grid: null };
  }
  const apply = !!detected && s.source === source && s.pending === null;
  return { state: { ...s, results }, grid: apply ? detected : null };
}

/** A detection failed with an error (not "no beat"): stored like no-beat so it is not retried in a loop. */
export function analysisFailed(s: FollowState, source: FollowSource, message: string): FollowState {
  return { ...s, pending: s.pending === source ? null : s.pending, results: { ...s.results, [source]: { state: "error", message } } };
}

/** A detection was cancelled: forget it so that picking the source again re-runs it. */
export function analysisCancelled(s: FollowState, source: FollowSource): FollowState {
  const results = { ...s.results };
  delete results[source];
  return { ...s, pending: s.pending === source ? null : s.pending, results };
}

export interface FollowChoice {
  source: FollowSource;
  label: string;
  /**
   * Can be followed now: always for the mix; a stem once it has been separated (or once it has a
   * cached detection, which stays usable even if a later run at another quality replaced the stems).
   */
  available: boolean;
  /** "ready" | "analysing" | "error" | "idle", from the cached detection. */
  state: TempoStatus["state"];
  /** Why it cannot be followed (e.g. no steady beat in that stem). */
  message?: string;
}

/** The selector's choices: the full mix, then every instrument in canonical order. */
export function followChoices(s: FollowState, stems: StemSet | null | undefined, instruments: readonly Instrument[] = INSTRUMENTS): FollowChoice[] {
  const sources: FollowSource[] = ["mix", ...instruments];
  return sources.map((source) => {
    const r = s.results[source];
    return {
      source,
      label: sourceLabel(source),
      available: source === "mix" || !!stems?.[source]?.length || r?.state === "ready",
      state: r?.state ?? "idle",
      message: r?.state === "error" ? r.message : undefined,
    };
  });
}
