/**
 * Metronome helpers for a constant-tempo BeatGrid: beat enumeration, grid edits, click synthesis
 * and sample-accurate click mixing (used for both live playback buffers and export).
 */
import type { Beat, BeatGrid } from "@/types/tempo";

export const MIN_METRONOME_BPM = 30;
export const MAX_METRONOME_BPM = 300;
export const CLICK_DURATION_SEC = 0.035;

const barLength = (g: BeatGrid) => (60 / g.bpm) * g.beatsPerBar;

function normalise(t: number, bar: number): number {
  let r = ((t % bar) + bar) % bar;
  if (r >= bar - 1e-9) r = 0;
  return r;
}

/** Beats with from <= time < to (song seconds), never before 0. Downbeats are accented. */
export function beatsInRange(grid: BeatGrid, from: number, to: number): Beat[] {
  const out: Beat[] = [];
  if (!(grid.bpm > 0) || !(to > from)) return out;
  const period = 60 / grid.bpm;
  const lo = Math.max(0, from);
  const bpb = Math.max(1, Math.round(grid.beatsPerBar));
  let k = Math.ceil((lo - grid.firstBeat) / period - 1e-9);
  for (;;) {
    const t = grid.firstBeat + k * period;
    if (t >= to) break;
    if (t >= lo) out.push({ time: t, accent: ((k % bpb) + bpb) % bpb === 0 });
    k++;
  }
  return out;
}

/** Change the tempo; the downbeat at firstBeat stays where it is (re-normalised into one bar). */
export function withBpm(grid: BeatGrid, bpm: number): BeatGrid {
  const b = Number.isFinite(bpm) ? Math.min(MAX_METRONOME_BPM, Math.max(MIN_METRONOME_BPM, bpm)) : grid.bpm;
  const next = { ...grid, bpm: b };
  return { ...next, firstBeat: normalise(grid.firstBeat, barLength(next)) };
}

/**
 * Least-squares fit of tap times (seconds, in tap order) to t_i = t0 + i * beat. Returns the
 * unrounded BPM and t0 (the fitted time of the first tap), or null for fewer than 2 taps or a
 * non-increasing sequence.
 */
export function fitTaps(times: readonly number[]): { bpm: number; t0: number } | null {
  const n = times.length;
  if (n < 2) return null;
  for (let i = 1; i < n; i++) if (!(times[i] > times[i - 1])) return null;
  const mx = (n - 1) / 2;
  let my = 0;
  for (const t of times) my += t;
  my /= n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (i - mx) * (times[i] - my);
    sxx += (i - mx) * (i - mx);
  }
  const beat = sxy / sxx;
  if (!(beat > 0)) return null;
  return { bpm: 60 / beat, t0: my - beat * mx };
}

/**
 * Grid from taps made along with the music, in song seconds: BPM and beat phase both come from
 * the taps (least squares, BPM not rounded). The bar position of `base`'s downbeat is kept (the
 * tapped beat nearest to it becomes the downbeat); without a base, the first tap is the downbeat.
 */
export function gridFromTaps(times: readonly number[], base: BeatGrid | null): BeatGrid | null {
  const fit = fitTaps(times);
  if (!fit) return null;
  const bpm = Math.min(MAX_METRONOME_BPM, Math.max(MIN_METRONOME_BPM, fit.bpm));
  const beat = 60 / bpm;
  const beatsPerBar = Math.max(1, Math.round(base?.beatsPerBar ?? 4));
  const last = fit.t0 + (times.length - 1) * (60 / fit.bpm); // fitted time of the latest tap
  let down = fit.t0;
  if (base && base.bpm > 0) {
    const oldBar = barLength(base);
    const oldDown = base.firstBeat + Math.round((last - base.firstBeat) / oldBar) * oldBar;
    down = last + Math.round((oldDown - last) / beat) * beat;
  }
  return { bpm, firstBeat: normalise(down, beat * beatsPerBar), beatsPerBar, confidence: base?.confidence ?? 0 };
}

/** Beats per bar the metronome can be set to (the detector reports 3 or 4). */
export const METER_CHOICES = [3, 4] as const;

/**
 * Change the meter (beats per bar), keeping the BPM and one downbeat: the downbeat of the bar
 * that contains `anchor` (song seconds, e.g. the playhead), or the next one if that bar starts
 * before 0 (so the default anchor 0 keeps the first downbeat of the song).
 */
export function withBeatsPerBar(grid: BeatGrid, beatsPerBar: number, anchor = 0): BeatGrid {
  const bpb = Math.max(1, Math.round(beatsPerBar));
  if (!Number.isFinite(bpb) || bpb === grid.beatsPerBar) return grid;
  const bar = barLength(grid);
  const at = Number.isFinite(anchor) ? anchor : 0;
  let keep = grid.firstBeat + Math.floor((at - grid.firstBeat) / bar + 1e-9) * bar;
  if (keep < 0) keep += bar; // a bar starting before the song: keep its first audible downbeat
  const next = { ...grid, beatsPerBar: bpb };
  return { ...next, firstBeat: normalise(keep, barLength(next)) };
}

/** The grids before and after the last meter change (see changeMeter). */
export interface MeterUndo {
  before: BeatGrid;
  after: BeatGrid;
}

/**
 * Meter button: withBeatsPerBar, except that switching straight back (the grid unchanged since
 * the last meter change) restores the grid from before it. Going 4/4 -> 3/4 -> 4/4 otherwise
 * loses which beat of the 4/4 bar was the downbeat: two 4/4 grids a beat apart share a 3/4 grid.
 */
export function changeMeter(grid: BeatGrid, beatsPerBar: number, anchor: number, undo: MeterUndo | null): { grid: BeatGrid; undo: MeterUndo | null } {
  if (undo && undo.after === grid && undo.before.beatsPerBar === Math.round(beatsPerBar)) return { grid: undo.before, undo: null };
  const next = withBeatsPerBar(grid, beatsPerBar, anchor);
  return next === grid ? { grid, undo } : { grid: next, undo: { before: grid, after: next } };
}

/** Move the accent (downbeat) by a whole number of beats (positive = later). */
export function shiftDownbeat(grid: BeatGrid, beats: number): BeatGrid {
  const t = grid.firstBeat + Math.round(beats) * (60 / grid.bpm);
  return { ...grid, firstBeat: normalise(t, barLength(grid)) };
}

/**
 * A short woodblock-like click: a decaying sine (1.6 kHz accent / 1.1 kHz normal) with a faster
 * decaying upper partial, 1 ms raised-cosine attack, zero-mean, faded to 0 at the end, peak 0.9.
 */
/** Length in samples of one click at `sampleRate`. */
export function clickLength(sampleRate: number): number {
  return Math.max(8, Math.round(CLICK_DURATION_SEC * sampleRate));
}

export function makeClick(sampleRate: number, accent: boolean): Float32Array {
  const n = clickLength(sampleRate);
  const f = accent ? 1600 : 1100;
  const attack = Math.max(2, Math.round(0.001 * sampleRate));
  const release = Math.max(2, Math.round(0.004 * sampleRate));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let env = Math.exp(-t / 0.008);
    if (i < attack) env *= 0.5 - 0.5 * Math.cos((Math.PI * i) / attack);
    if (i >= n - release) env *= 0.5 - 0.5 * Math.cos((Math.PI * (n - 1 - i)) / release);
    out[i] = env * (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.exp(-t / 0.003) * Math.sin(2 * Math.PI * f * 2.7 * t));
  }
  // Remove DC with a Hann-shaped correction (keeps both edges at exactly 0).
  let mean = 0, wsum = 0;
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    mean += out[i];
    wsum += w[i];
  }
  const k = mean / wsum;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    out[i] -= k * w[i];
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const res = new Float32Array(n);
  const g = peak > 0 ? 0.9 / peak : 0;
  for (let i = 0; i < n; i++) res[i] = out[i] * g;
  res[0] = 0;
  res[n - 1] = 0;
  return res;
}

const clickCache = new Map<string, Float32Array>();
function cachedClick(sampleRate: number, accent: boolean): Float32Array {
  const key = `${sampleRate}:${accent ? 1 : 0}`;
  let c = clickCache.get(key);
  if (!c) {
    c = makeClick(sampleRate, accent);
    clickCache.set(key, c);
  }
  return c;
}

/**
 * Add metronome clicks in place. `channels` hold song samples [startSample, startSample + length);
 * every beat whose click overlaps that window is mixed sample-accurately (partial clicks at the
 * edges are cut, never written out of bounds). Gain is linear (1 = clicks peak at 0.9).
 */
export function mixClicks(channels: Float32Array[], sampleRate: number, grid: BeatGrid, gain: number, startSample = 0): void {
  if (!channels.length || !(gain > 0) || !(sampleRate > 0)) return;
  const len = channels.reduce((m, c) => Math.min(m, c.length), Infinity);
  if (!(len > 0)) return;
  const clickLen = cachedClick(sampleRate, false).length;
  const from = (startSample - clickLen) / sampleRate;
  const to = (startSample + len) / sampleRate;
  for (const beat of beatsInRange(grid, from, to)) {
    const click = cachedClick(sampleRate, beat.accent);
    const pos = Math.round(beat.time * sampleRate) - startSample;
    const j0 = Math.max(0, -pos);
    const j1 = Math.min(click.length, len - pos);
    for (const ch of channels) {
      for (let j = j0; j < j1; j++) ch[pos + j] += click[j] * gain;
    }
  }
}
