/**
 * Builds the final signal from the original mix and the separated stems, applying the user's
 * settings. Pure functions: used by the export worker and the unit tests.
 *
 *   result   = original − removalAmount × Σ stems[removed]
 *   removed  = Σ stems[removed]            (the removed instruments on their own, at unity)
 *   original = original
 *
 * Processing order: track → mono fold → output gain × loudness normalisation → fades → peak
 * ceiling → metronome clicks. The ceiling only ever reduces the music for the music's own peaks,
 * so turning the click on never makes the song quieter. Clicks are mixed after the level stage so
 * they sound at the chosen volume whatever the music's loudness, fade with the track, and each
 * click is turned down just enough that music + click stays under the ceiling (never clipped).
 */
import type { Instrument, StemSet } from "@/types/separation";
import type { BeatGrid } from "@/types/tempo";
import { resolveSelection } from "@/lib/instrument-labels";
import { dbToGain, peakOf } from "./audio-buffer-utils";
import { integratedLoudness } from "./loudness";
import { beatsInRange, clickLength, mixClicks } from "./metronome";

export type RenderTrack = "result" | "removed" | "original";

export interface RenderSettings {
  /** 0..1: fraction of the removed instruments' estimated stems subtracted from the mix. */
  removalAmount: number;
  /** Output gain in dB (applies to the music, not to metronome clicks). */
  outputGainDb: number;
  /** true: keep the original stereo image; false: fold to mono (both channels identical). */
  preserveStereo: boolean;
  /** Normalise integrated loudness to `targetLufs`, limited by the peak ceiling. */
  normalizeLoudness: boolean;
  targetLufs: number;
  fadeInSec: number;
  fadeOutSec: number;
}

export const DEFAULT_RENDER: RenderSettings = {
  removalAmount: 1,
  outputGainDb: 0,
  preserveStereo: true,
  normalizeLoudness: false,
  targetLufs: -14,
  fadeInSec: 0,
  fadeOutSec: 0,
};

/** Metronome mixed into an export. `volume` is linear 0..1 (1 = clicks peak at 0.9 FS). */
export interface RenderMetronome {
  grid: BeatGrid;
  volume: number;
}

/** Highest sample peak allowed in exports (-0.3 dBFS) to avoid clipping on decode/conversion. */
export const PEAK_CEILING = 0.966;

export interface RenderReport {
  /** Gain applied to the music (output gain × loudness × ceiling), in dB. */
  appliedGainDb: number;
  peakLimited: boolean;
  loudnessLufs?: number;
}

/**
 * The removed instruments in canonical order, each required to have a stem. Overlaps are
 * resolved first (resolveSelection): with "other" removed, guitar/piano are not subtracted again.
 */
function removedStems(stems: StemSet, removed: readonly Instrument[]): Float32Array[][] {
  const out: Float32Array[][] = [];
  for (const id of resolveSelection(removed)) {
    const s = stems[id];
    if (!s || !s.length) throw new Error(`No separated ${id} stem is available.`);
    out.push(s);
  }
  return out;
}

export function render(
  original: Float32Array[],
  stems: StemSet,
  removed: readonly Instrument[],
  sampleRate: number,
  s: RenderSettings,
  track: RenderTrack,
  metronome?: RenderMetronome | null,
): { channels: Float32Array[]; report: RenderReport } {
  if (!original.length) throw new Error("No audio to render.");
  const n = original[0].length;
  const parts = track === "original" ? [] : removedStems(stems, removed);
  if (track !== "original" && !parts.length) throw new Error("Choose at least one removed instrument to export.");
  const k = track === "result" ? -s.removalAmount : 1;

  let out: Float32Array[] = original.map((ch, c) => {
    const o = new Float32Array(n);
    if (track !== "removed") o.set(ch.subarray(0, n));
    if (track === "original" || k === 0) return o;
    for (const stem of parts) {
      const d = stem[c] ?? stem[0];
      const m = Math.min(n, d.length);
      for (let i = 0; i < m; i++) o[i] += k * d[i];
    }
    return o;
  });

  if (!s.preserveStereo && out.length > 1) {
    const mono = new Float32Array(n);
    const w = 1 / out.length;
    for (const ch of out) for (let i = 0; i < n; i++) mono[i] += ch[i] * w;
    out = out.map(() => mono.slice());
  }

  let gain = dbToGain(s.outputGainDb);
  let loudnessLufs: number | undefined;
  if (s.normalizeLoudness) {
    const l = integratedLoudness(out, sampleRate);
    if (isFinite(l)) {
      loudnessLufs = l;
      gain *= dbToGain(s.targetLufs - l);
    }
  }
  if (gain !== 1) for (const ch of out) for (let i = 0; i < n; i++) ch[i] *= gain;

  applyFades(out, sampleRate, s.fadeInSec, s.fadeOutSec);

  const peak = peakOf(out);
  let peakLimited = false;
  if (peak > PEAK_CEILING) {
    const g = PEAK_CEILING / peak; // reduce level instead of clipping
    for (const ch of out) for (let i = 0; i < n; i++) ch[i] *= g;
    gain *= g;
    peakLimited = true;
  }

  if (metronome && metronome.volume > 0) mixClicksUnderCeiling(out, sampleRate, metronome, s.fadeInSec, s.fadeOutSec);
  return { channels: out, report: { appliedGainDb: 20 * Math.log10(gain), peakLimited, loudnessLufs } };
}

/**
 * Adds the metronome clicks (faded like the music) after the music's ceiling stage. Each click is
 * scaled by the largest gain <= 1 that keeps |music + click| <= PEAK_CEILING on every sample it
 * covers, so a click on a loud passage gets quieter instead of lowering the whole song.
 */
export function mixClicksUnderCeiling(out: Float32Array[], sampleRate: number, m: RenderMetronome, fadeIn: number, fadeOut: number): void {
  const n = out[0]?.length ?? 0;
  if (!n) return;
  const clicks = new Float32Array(n);
  mixClicks([clicks], sampleRate, m.grid, m.volume);
  applyFades([clicks], sampleRate, fadeIn, fadeOut);
  const span = clickLength(sampleRate);
  for (const beat of beatsInRange(m.grid, 0, n / sampleRate)) {
    const a = Math.max(0, Math.round(beat.time * sampleRate));
    const b = Math.min(n, a + span);
    let g = 1;
    for (let i = a; i < b; i++) {
      const c = Math.abs(clicks[i]);
      if (c === 0) continue;
      for (const ch of out) g = Math.min(g, Math.max(0, PEAK_CEILING - Math.abs(ch[i])) / c);
    }
    for (const ch of out) for (let i = a; i < b; i++) ch[i] += clicks[i] * g;
  }
}

/** Equal-power (sine) fades. */
export function applyFades(channels: Float32Array[], sampleRate: number, fadeIn: number, fadeOut: number): void {
  const n = channels[0]?.length ?? 0;
  const fi = Math.min(n, Math.round(fadeIn * sampleRate));
  const fo = Math.min(n, Math.round(fadeOut * sampleRate));
  for (const ch of channels) {
    for (let i = 0; i < fi; i++) ch[i] *= Math.sin((0.5 * Math.PI * i) / fi);
    for (let i = 0; i < fo; i++) ch[n - 1 - i] *= Math.sin((0.5 * Math.PI * i) / fo);
  }
}
