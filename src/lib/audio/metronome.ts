/**
 * Metronome helpers for a BeatGrid (constant tempo, or a beat map that follows a drifting band):
 * beat enumeration, grid edits, click synthesis and sample-accurate click mixing (used for both
 * live playback buffers and export). beatsInRange is the one place that turns a grid into beats.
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

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** The grid's beat map, if it has a usable one (see BeatGrid). */
function mapOf(grid: BeatGrid): { beats: number[]; down: number } | null {
  const b = grid.beats;
  if (!b || b.length < 2 || !Number.isFinite(grid.downbeatIndex)) return null;
  return { beats: b, down: Math.round(grid.downbeatIndex as number) };
}

/** First index i with beats[i] >= t (beats ascending). */
function lowerBound(beats: readonly number[], t: number): number {
  let lo = 0, hi = beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Beats of a mapped grid with lo <= time < to. Beat index i is beats[i] inside the map and
 * continues at the constant period from the map's ends outside it (index -1 is one period before
 * beats[0], index n one period after beats[n-1]).
 */
function mappedBeats(beats: readonly number[], down: number, bpb: number, period: number, lo: number, to: number, out: Beat[]): void {
  const n = beats.length;
  const first = beats[0], last = beats[n - 1];
  const push = (i: number, t: number) => {
    if (t >= lo && t < to) out.push({ time: t, accent: mod(i - down, bpb) === 0 });
  };
  if (lo < first) {
    for (let i = Math.ceil((lo - first) / period - 1e-9); i < 0; i++) {
      const t = first + i * period;
      if (t >= to) return;
      push(i, t);
    }
  }
  for (let i = lowerBound(beats, lo); i < n; i++) {
    if (beats[i] >= to) return;
    push(i, beats[i]);
  }
  for (let k = Math.max(1, Math.ceil((lo - last) / period - 1e-9)); ; k++) {
    const t = last + k * period;
    if (t >= to) return;
    push(n - 1 + k, t);
  }
}

/**
 * Beats with from <= time < to (song seconds), never before 0. Downbeats are accented. The single
 * source of beat times: playback scheduling and export mixing both read the grid through this.
 */
export function beatsInRange(grid: BeatGrid, from: number, to: number): Beat[] {
  const out: Beat[] = [];
  if (!(grid.bpm > 0) || !(to > from)) return out;
  const period = 60 / grid.bpm;
  const lo = Math.max(0, from);
  const bpb = Math.max(1, Math.round(grid.beatsPerBar));
  const map = mapOf(grid);
  if (map) {
    mappedBeats(map.beats, map.down, bpb, period, lo, to, out);
    return out;
  }
  let k = Math.ceil((lo - grid.firstBeat) / period - 1e-9);
  for (;;) {
    const t = grid.firstBeat + k * period;
    if (t >= to) break;
    if (t >= lo) out.push({ time: t, accent: ((k % bpb) + bpb) % bpb === 0 });
    k++;
  }
  return out;
}

/**
 * The tempo to show for a grid: the median tempo of its beat map (the band's typical tempo when
 * it drifts), otherwise its BPM.
 */
export function displayBpm(grid: BeatGrid): number {
  const map = mapOf(grid);
  if (!map) return grid.bpm;
  const iv: number[] = [];
  for (let i = 1; i < map.beats.length; i++) iv.push(map.beats[i] - map.beats[i - 1]);
  iv.sort((a, b) => a - b);
  const mid = iv.length >> 1;
  const med = iv.length % 2 ? iv[mid] : (iv[mid - 1] + iv[mid]) / 2;
  return med > 0 ? 60 / med : grid.bpm;
}

/** The grid without its beat map (constant fields only). */
function constantPart(grid: BeatGrid): BeatGrid {
  return { bpm: grid.bpm, firstBeat: grid.firstBeat, beatsPerBar: grid.beatsPerBar, confidence: grid.confidence };
}

/**
 * Set a new constant tempo (typed BPM): the beat map, if any, is dropped; the downbeat at
 * firstBeat stays where it is (re-normalised into one bar). For a mapped grid that is the
 * mapped downbeat nearest the middle of the map, so the accents stay on the same bars there.
 */
export function withBpm(grid: BeatGrid, bpm: number): BeatGrid {
  const b = Number.isFinite(bpm) ? Math.min(MAX_METRONOME_BPM, Math.max(MIN_METRONOME_BPM, bpm)) : grid.bpm;
  const map = mapOf(grid);
  let down = grid.firstBeat;
  if (map) {
    const mid = map.beats[map.beats.length >> 1];
    down = nearestDownbeat(grid, mid) ?? down;
  }
  const next = { ...constantPart(grid), bpm: b };
  return { ...next, firstBeat: normalise(down, barLength(next)) };
}

/** Time of the grid's downbeat nearest to t (any grid), or null if it has none near. */
function nearestDownbeat(grid: BeatGrid, t: number): number | null {
  const span = 2 * barLength(grid);
  let best: number | null = null;
  for (const b of beatsInRange(grid, t - span, t + span)) if (b.accent && (best === null || Math.abs(b.time - t) < Math.abs(best - t))) best = b.time;
  return best;
}

/**
 * Halve (factor 0.5) or double (factor 2) the tempo. A beat map is kept: halving keeps every
 * other beat (those in step with the downbeat), doubling inserts a beat midway between
 * neighbours; the downbeat stays on the same beat and the meter is unchanged. Other factors, or a
 * result outside the metronome's range, behave like withBpm.
 */
export function scaleTempo(grid: BeatGrid, factor: 0.5 | 2): BeatGrid {
  const map = mapOf(grid);
  const bpm = grid.bpm * factor;
  if (!map || !(bpm >= MIN_METRONOME_BPM && bpm <= MAX_METRONOME_BPM) || (factor !== 0.5 && factor !== 2)) return withBpm(grid, bpm);
  const { beats, down } = map;
  let next: number[];
  let nextDown: number;
  if (factor === 0.5) {
    const start = mod(down, 2);
    next = beats.filter((_, i) => i % 2 === start);
    nextDown = (down - start) / 2;
  } else {
    next = [];
    for (let i = 0; i < beats.length; i++) {
      next.push(beats[i]);
      if (i + 1 < beats.length) next.push((beats[i] + beats[i + 1]) / 2);
    }
    nextDown = 2 * down;
  }
  const constant = withBpm(grid, bpm);
  if (next.length < 2) return constant;
  const bpb = Math.max(1, Math.round(grid.beatsPerBar));
  return { ...constant, beats: next, downbeatIndex: mod(nextDown, bpb) };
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
    const constDown = base.firstBeat + Math.round((last - base.firstBeat) / oldBar) * oldBar;
    const oldDown = mapOf(base) ? nearestDownbeat(base, last) ?? constDown : constDown;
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
  const at = Number.isFinite(anchor) ? anchor : 0;
  const map = mapOf(grid);
  if (map) {
    // Same rule on the map's beat indices: the downbeat of the bar holding the anchor's beat.
    const old = Math.max(1, Math.round(grid.beatsPerBar));
    const i = Math.max(0, lowerBound(map.beats, at + 1e-9) - 1);
    let keep = map.down + Math.floor((i - map.down) / old) * old;
    if (keep < 0) keep += old;
    const constant = withBeatsPerBarConstant(grid, bpb, at);
    return { ...constant, beats: map.beats, downbeatIndex: mod(keep, bpb) };
  }
  return withBeatsPerBarConstant(grid, bpb, at);
}

function withBeatsPerBarConstant(grid: BeatGrid, bpb: number, at: number): BeatGrid {
  const bar = barLength(grid);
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

/** Move the accent (downbeat) by a whole number of beats (positive = later); keeps a beat map. */
export function shiftDownbeat(grid: BeatGrid, beats: number): BeatGrid {
  const n = Math.round(beats);
  const t = grid.firstBeat + n * (60 / grid.bpm);
  const next = { ...grid, firstBeat: normalise(t, barLength(grid)) };
  const map = mapOf(grid);
  if (map) next.downbeatIndex = mod(map.down + n, Math.max(1, Math.round(grid.beatsPerBar)));
  return next;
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
