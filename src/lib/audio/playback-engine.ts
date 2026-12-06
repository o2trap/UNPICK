/**
 * Sample-synchronised playback of the original mix, the separated stems and a metronome.
 *
 * The original and every stem are started together on the same AudioContext clock and mixed
 * through gains:
 *   original    -> origGain (1 | 0)
 *   stem[i]     -> stemGain[i] (0 | -reduction | 1; 0 for stems not in the removed set)
 * so "result" = original − reduction × Σ removed stems is computed live, and switching between
 * Original / Result / Removed is instant and never loses the playback position.
 *
 *   origGain + stemGains -> music (output gain) -> master (volume, mute) -> limiter -> destination | monoFold
 *   metronome clicks     -> metroGain (metronome volume) ---^
 *
 * The limiter is a static soft clipper (see softLimitCurve): exactly transparent up to 0.9 FS,
 * then a smooth knee that never exceeds 1.0, so a loud passage plus a metronome click is rounded
 * off instead of hard-clipping at the output.
 *
 * Metronome clicks are scheduled with a look-ahead scheduler: every ~25 ms the next ~120 ms of
 * song time is mapped to context time (including loop wrap-around) and each beat is played as a
 * precomputed click AudioBuffer started at its exact context time.
 */
import type { Instrument, StemSet } from "@/types/separation";
import { INSTRUMENTS } from "@/types/separation";
import type { BeatGrid } from "@/types/tempo";
import { resolveSelection } from "@/lib/instrument-labels";
import { beatsInRange, makeClick } from "./metronome";

export type MonitorMode = "original" | "result" | "removed";

/** Peak input level (FS) the output limiter maps without hard clipping. */
export const LIMITER_RANGE = 2;
/** Level up to which the output limiter is exactly transparent. */
export const LIMITER_THRESHOLD = 0.9;

/** Static soft-limit transfer function: identity up to the threshold, then a tanh knee to 1.0. */
export function softLimit(x: number): number {
  const a = Math.abs(x);
  if (a <= LIMITER_THRESHOLD) return x;
  const k = 1 - LIMITER_THRESHOLD;
  return Math.sign(x) * (LIMITER_THRESHOLD + k * Math.tanh((a - LIMITER_THRESHOLD) / k));
}

/**
 * WaveShaper curve for softLimit over inputs ±LIMITER_RANGE (fed through a 1/LIMITER_RANGE gain).
 * The shaper interpolates linearly between points, so the identity part is reproduced exactly.
 */
export function softLimitCurve(points = 8193): Float32Array<ArrayBuffer> {
  const c = new Float32Array(points);
  for (let i = 0; i < points; i++) c[i] = softLimit(LIMITER_RANGE * (-1 + (2 * i) / (points - 1)));
  return c;
}

export interface PlaybackState {
  playing: boolean;
  position: number;
  duration: number;
}

type Listener = (s: PlaybackState) => void;

/** How a running playback maps context time to song time. */
export interface PlaybackTiming {
  /** Context time at which song position `startOffset` plays. */
  startCtxTime: number;
  startOffset: number;
  duration: number;
  /** Loop bounds in song seconds when looping (startOffset is inside them), else null. */
  loop: [number, number] | null;
}

export interface ScheduledClick {
  /** Context time to start the click. */
  when: number;
  accent: boolean;
  /** Song time of the beat. */
  songTime: number;
}

/**
 * Beats that play during the context-time window [ctxFrom, ctxTo), as context start times.
 * Windows that tile time ([a,b), [b,c), ...) never yield the same beat twice. Beats are limited
 * to [0, duration) and, when looping, to the loop region; beats after a wrap are placed in the
 * next loop cycle.
 */
export function clicksInWindow(grid: BeatGrid, t: PlaybackTiming, ctxFrom: number, ctxTo: number): ScheduledClick[] {
  const out: ScheduledClick[] = [];
  const from = Math.max(ctxFrom, t.startCtxTime);
  if (!(ctxTo > from) || !(grid.bpm > 0)) return out;
  // "raw" = song position if the timeline never wrapped.
  const r0 = t.startOffset + (from - t.startCtxTime);
  const r1 = t.startOffset + (ctxTo - t.startCtxTime);
  const toCtx = (raw: number) => t.startCtxTime + (raw - t.startOffset);
  if (!t.loop) {
    for (const b of beatsInRange(grid, r0, Math.min(r1, t.duration))) out.push({ when: toCtx(b.time), accent: b.accent, songTime: b.time });
    return out;
  }
  const [a, end] = t.loop;
  const L = end - a;
  if (!(L > 0)) return out;
  const n0 = Math.max(0, Math.floor((r0 - a) / L));
  const n1 = Math.max(0, Math.floor((r1 - a) / L));
  for (let n = n0; n <= n1; n++) {
    const lo = Math.max(a, r0 - n * L);
    const hi = Math.min(end, r1 - n * L, t.duration);
    for (const b of beatsInRange(grid, lo, hi)) out.push({ when: toCtx(b.time + n * L), accent: b.accent, songTime: b.time });
  }
  return out;
}

const SCHEDULER_INTERVAL_MS = 25;
const LOOKAHEAD_SEC = 0.12;
/** Background tabs throttle timers to ~1 s, so schedule further ahead while hidden. */
const HIDDEN_LOOKAHEAD_SEC = 1.6;

interface StemTrack {
  buffer: AudioBuffer;
  gain: GainNode;
}

export class PlaybackEngine {
  private ctx: AudioContext | null = null;
  private original: AudioBuffer | null = null;
  private stems = new Map<Instrument, StemTrack>();
  private sources: AudioBufferSourceNode[] = [];
  private origGain!: GainNode;
  private music!: GainNode;
  private master!: GainNode;
  private limiter!: WaveShaperNode;
  private monoFold!: GainNode;
  private metroGain!: GainNode;
  private clickBuffers: { accent: AudioBuffer; normal: AudioBuffer } | null = null;
  private clicks = new Set<{ src: AudioBufferSourceNode; when: number }>();
  private schedTimer: ReturnType<typeof setInterval> | null = null;
  /** Context time up to which clicks have been scheduled. */
  private schedHorizon = 0;
  private startCtxTime = 0;
  private startOffset = 0;
  private _playing = false;
  private raf = 0;
  private listeners = new Set<Listener>();
  private playToken = 0;
  /** True while play() awaits ctx.resume(); a pause in that window cancels the pending start. */
  private pending = false;

  mode: MonitorMode = "original";
  removed: Instrument[] = [];
  reduction = 1;
  volume = 0.9;
  outputGainDb = 0;
  muted = false;
  preserveStereo = true;
  loop = false;
  loopRegion: [number, number] | null = null;
  beatGrid: BeatGrid | null = null;
  metronome = false;
  metronomeVolume = 0.6;

  private ensureContext(sampleRate: number): AudioContext {
    if (this.ctx && this.ctx.sampleRate === sampleRate) return this.ctx;
    this.stopScheduler();
    this.cancelClicks(true);
    this.releaseStems();
    this.ctx?.close().catch(() => {});
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate, latencyHint: "playback" });
    } catch {
      ctx = new AudioContext({ latencyHint: "playback" }); // browser resamples on the fly
    }
    this.ctx = ctx;
    this.origGain = ctx.createGain();
    this.music = ctx.createGain();
    this.master = ctx.createGain();
    this.metroGain = ctx.createGain();
    // The shaper's curve spans inputs -1..1, so halve the signal first; the curve covers ±2 FS.
    const limiterIn = new GainNode(ctx, { gain: 1 / LIMITER_RANGE });
    this.limiter = new WaveShaperNode(ctx, { curve: softLimitCurve(), oversample: "none" });
    this.master.connect(limiterIn);
    limiterIn.connect(this.limiter);
    // A 1-channel "explicit" node downmixes to mono; the destination upmixes it to both speakers.
    this.monoFold = new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit", channelInterpretation: "speakers" });
    this.origGain.connect(this.music);
    this.music.connect(this.master);
    this.metroGain.connect(this.master);
    this.monoFold.connect(ctx.destination);
    this.clickBuffers = {
      accent: monoBuffer(ctx, makeClick(ctx.sampleRate, true)),
      normal: monoBuffer(ctx, makeClick(ctx.sampleRate, false)),
    };
    this.route();
    this.applyGains();
    return ctx;
  }

  private route() {
    if (!this.ctx) return;
    this.limiter.disconnect();
    this.limiter.connect(this.preserveStereo ? this.ctx.destination : this.monoFold);
  }

  load(original: { sampleRate: number; channels: Float32Array[] }) {
    this.stop();
    const ctx = this.ensureContext(original.sampleRate);
    this.original = toBuffer(ctx, original.sampleRate, original.channels);
    this.releaseStems();
    this.mode = "original";
    this.loopRegion = null;
    this.beatGrid = null;
    this.startOffset = 0;
    this.applyGains();
    this.emit();
  }

  private releaseStems() {
    for (const s of this.stems.values()) s.gain.disconnect();
    this.stems.clear();
  }

  /** Replace the separated stems (null clears them). Keeps the playback position. */
  setStems(stems: StemSet | null, sampleRate: number) {
    if (!this.ctx) return;
    const wasPlaying = this._playing;
    const pos = this.position;
    if (wasPlaying) this.pauseInternal();
    this.releaseStems();
    if (stems) {
      for (const id of INSTRUMENTS) {
        const ch = stems[id];
        if (!ch || !ch.length || !ch[0].length) continue;
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        gain.connect(this.music);
        this.stems.set(id, { buffer: toBuffer(this.ctx, sampleRate, ch), gain });
      }
    }
    if (!this.stems.size) this.mode = "original";
    this.applyGains();
    this.startOffset = pos;
    if (wasPlaying) void this.play();
    this.emit();
  }

  /**
   * Instruments removed from the mix in "result" mode and soloed in "removed" mode. Overlaps are
   * resolved (resolveSelection), so with "other" removed guitar/piano are never subtracted twice.
   */
  setRemoved(instruments: readonly Instrument[]) {
    this.removed = resolveSelection(instruments);
    this.applyGains();
    this.emit();
  }

  get hasStems() {
    return this.stems.size > 0;
  }
  /** Instruments that currently have a loaded stem. */
  get stemInstruments(): Instrument[] {
    return [...this.stems.keys()];
  }
  get duration() {
    return this.original?.duration ?? 0;
  }
  get playing() {
    return this._playing;
  }
  get position(): number {
    if (!this.ctx || !this._playing) return this.startOffset;
    const elapsed = this.ctx.currentTime - this.startCtxTime;
    let p = this.startOffset + elapsed;
    if (this.loop) {
      const [a, b] = this.loopBounds();
      if (p >= b && b > a) p = a + ((p - a) % (b - a));
    }
    return Math.min(p, this.duration);
  }

  /**
   * Song time the listener hears right now while playing (position minus the output latency),
   * or null when stopped. Used to map taps to song time.
   */
  get audiblePosition(): number | null {
    if (!this.ctx || !this._playing) return null;
    const latency = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
    return Math.max(0, this.position - latency);
  }

  private loopBounds(): [number, number] {
    return this.loopRegion ?? [0, this.duration];
  }

  setMode(mode: MonitorMode) {
    if (mode !== "original" && !this.hasStems) return;
    this.mode = mode;
    this.applyGains();
    this.emit();
  }
  setReduction(r: number) {
    this.reduction = r;
    this.applyGains();
  }
  setVolume(v: number) {
    this.volume = v;
    this.applyGains();
  }
  setOutputGainDb(db: number) {
    this.outputGainDb = db;
    this.applyGains();
  }
  setMuted(m: boolean) {
    this.muted = m;
    this.applyGains();
    this.emit();
  }
  setPreserveStereo(p: boolean) {
    this.preserveStereo = p;
    this.route();
  }
  setLoop(loop: boolean, region: [number, number] | null = this.loopRegion) {
    const pos = this.position;
    this.loop = loop;
    this.loopRegion = region;
    if (this._playing) {
      this.pauseInternal();
      this.startOffset = pos;
      void this.play();
    }
    this.emit();
  }

  /** Beat grid for the metronome (song seconds). null disables clicks until a grid is set. */
  setBeatGrid(grid: BeatGrid | null) {
    this.beatGrid = grid;
    this.rescheduleClicks();
  }
  setMetronome(on: boolean) {
    this.metronome = on;
    this.rescheduleClicks();
  }
  /** 0..1, linear (1 = clicks peak at 0.9 FS before master volume). */
  setMetronomeVolume(v: number) {
    this.metronomeVolume = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
    this.applyGains();
  }

  private applyGains() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const ramp = (g: AudioParam, v: number) => {
      g.cancelScheduledValues(t);
      g.setTargetAtTime(v, t, 0.012); // ~12 ms de-click ramp
    };
    ramp(this.origGain.gain, this.mode === "removed" ? 0 : 1);
    const removedGain = this.mode === "original" ? 0 : this.mode === "removed" ? 1 : -this.reduction;
    for (const [id, s] of this.stems) ramp(s.gain.gain, this.removed.includes(id) ? removedGain : 0);
    ramp(this.music.gain, Math.pow(10, this.outputGainDb / 20));
    ramp(this.master.gain, this.muted ? 0 : this.volume);
    ramp(this.metroGain.gain, this.metronomeVolume);
  }

  async play() {
    if (!this.ctx || !this.original || this._playing) return;
    const token = ++this.playToken;
    if (this.ctx.state === "suspended") {
      this.pending = true;
      try {
        await this.ctx.resume();
      } finally {
        if (token === this.playToken) this.pending = false;
      }
    }
    // A pause/stop/second play() may have happened while resuming.
    if (token !== this.playToken || this._playing || !this.ctx || !this.original) return;
    let offset = this.startOffset;
    if (offset >= this.duration - 0.01) offset = 0;
    const [la, lb] = this.loopBounds();
    if (this.loop && (offset < la || offset >= lb)) offset = la;
    const when = this.ctx.currentTime + 0.03;
    const make = (buf: AudioBuffer, dest: AudioNode) => {
      const s = this.ctx!.createBufferSource();
      s.buffer = buf;
      if (this.loop) {
        s.loop = true;
        s.loopStart = la;
        s.loopEnd = lb;
      }
      s.connect(dest);
      s.start(when, offset);
      return s;
    };
    this.sources = [make(this.original, this.origGain)];
    for (const s of this.stems.values()) this.sources.push(make(s.buffer, s.gain));
    this.sources[0].onended = () => {
      if (this._playing && !this.loop) {
        this._playing = false;
        this.stopSources();
        this.stopScheduler();
        this.cancelClicks(true);
        this.startOffset = 0;
        this.emit();
      }
    };
    this.startCtxTime = when;
    this.startOffset = offset;
    this._playing = true;
    this.schedHorizon = when;
    this.startScheduler();
    this.tick();
    this.emit();
  }

  private stopSources() {
    for (const s of this.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
      s.disconnect();
    }
    this.sources = [];
  }

  private pauseInternal() {
    this.playToken++;
    const pos = this.position;
    this.stopSources();
    this.stopScheduler();
    this.cancelClicks(true);
    this._playing = false;
    this.startOffset = pos;
    cancelAnimationFrame(this.raf);
  }

  pause() {
    if (!this._playing) {
      this.playToken++; // cancel a play() still waiting for the audio context
      this.pending = false;
      return;
    }
    this.pauseInternal();
    this.emit();
  }

  stop() {
    this.pauseInternal();
    this.startOffset = this.loop && this.loopRegion ? this.loopRegion[0] : 0;
    this.emit();
  }

  toggle() {
    if (this._playing || this.pending) this.pause();
    else void this.play();
  }

  seek(sec: number) {
    const t = Math.max(0, Math.min(this.duration, sec));
    const was = this._playing;
    if (was) this.pauseInternal();
    this.startOffset = t;
    if (was) void this.play();
    else this.emit();
  }

  // ---- metronome scheduling ----

  private metronomeActive(): boolean {
    return this._playing && this.metronome && !!this.beatGrid && !!this.clickBuffers;
  }

  private startScheduler() {
    if (this.schedTimer !== null || !this.metronomeActive()) return;
    this.scheduleClicks();
    this.schedTimer = setInterval(this.scheduleClicks, SCHEDULER_INTERVAL_MS);
  }

  private stopScheduler() {
    if (this.schedTimer !== null) clearInterval(this.schedTimer);
    this.schedTimer = null;
  }

  /** Grid/metronome changed: drop clicks not yet sounding and schedule afresh from now. */
  private rescheduleClicks() {
    this.cancelClicks(false);
    if (!this.ctx || !this.metronomeActive()) {
      this.stopScheduler();
      return;
    }
    this.schedHorizon = Math.max(this.startCtxTime, this.ctx.currentTime);
    if (this.schedTimer === null) this.startScheduler();
    else this.scheduleClicks();
  }

  private scheduleClicks = () => {
    const ctx = this.ctx;
    if (!ctx || !this.metronomeActive() || !this.beatGrid || !this.clickBuffers) {
      this.stopScheduler();
      return;
    }
    const now = ctx.currentTime;
    const hidden = typeof document !== "undefined" && document.hidden;
    const to = now + (hidden ? HIDDEN_LOOKAHEAD_SEC : LOOKAHEAD_SEC);
    // Never schedule into the past: if the timer stalled, late beats are skipped, not played late.
    const from = Math.max(this.schedHorizon, now);
    if (!(to > from)) return;
    const timing: PlaybackTiming = {
      startCtxTime: this.startCtxTime,
      startOffset: this.startOffset,
      duration: this.duration,
      loop: this.loop ? this.loopBounds() : null,
    };
    for (const c of clicksInWindow(this.beatGrid, timing, from, to)) {
      const src = ctx.createBufferSource();
      src.buffer = c.accent ? this.clickBuffers.accent : this.clickBuffers.normal;
      src.connect(this.metroGain);
      const entry = { src, when: c.when };
      src.onended = () => {
        src.disconnect();
        this.clicks.delete(entry);
      };
      this.clicks.add(entry);
      src.start(c.when);
    }
    this.schedHorizon = to;
  };

  /** Stop scheduled clicks: all of them, or only those that have not started sounding yet. */
  private cancelClicks(all: boolean) {
    const now = this.ctx?.currentTime ?? 0;
    for (const entry of this.clicks) {
      if (!all && entry.when <= now) continue; // let a click that is already sounding finish
      entry.src.onended = null;
      try {
        entry.src.stop();
      } catch {
        /* not started / already stopped */
      }
      entry.src.disconnect();
      this.clicks.delete(entry);
    }
  }

  private tick = () => {
    this.emit();
    if (this._playing) this.raf = requestAnimationFrame(this.tick);
  };

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private snapshot(): PlaybackState {
    return { playing: this._playing, position: this.position, duration: this.duration };
  }

  private emit() {
    if (!this.listeners.size) return;
    const s = this.snapshot();
    for (const l of this.listeners) l(s);
  }

  async dispose() {
    this.pauseInternal();
    this.releaseStems();
    this.original = null;
    this.clickBuffers = null;
    await this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

function toBuffer(ctx: AudioContext, sampleRate: number, channels: Float32Array[]): AudioBuffer {
  const buf = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
  channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  return buf;
}

function monoBuffer(ctx: AudioContext, data: Float32Array): AudioBuffer {
  return toBuffer(ctx, ctx.sampleRate, [data]);
}
