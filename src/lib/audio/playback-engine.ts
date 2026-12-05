/**
 * Sample-synchronised playback of the original mix and the drum stem.
 *
 * Both buffers are started together on the same AudioContext clock and mixed through gains:
 *   original  -> origGain (1 | 0)
 *   drums     -> drumsGain (0 | -reduction | 1)
 * so "drumless" = original − reduction × drums is computed live, and switching between
 * Original / Drumless / Drum stem is instant and never loses the playback position.
 */
export type MonitorMode = "original" | "drumless" | "drums";

export interface PlaybackState {
  playing: boolean;
  position: number;
  duration: number;
}

type Listener = (s: PlaybackState) => void;

export class PlaybackEngine {
  private ctx: AudioContext | null = null;
  private original: AudioBuffer | null = null;
  private drums: AudioBuffer | null = null;
  private sources: AudioBufferSourceNode[] = [];
  private origGain!: GainNode;
  private drumsGain!: GainNode;
  private master!: GainNode;
  private monoFold!: GainNode;
  private startCtxTime = 0;
  private startOffset = 0;
  private _playing = false;
  private raf = 0;
  private listeners = new Set<Listener>();
  private playToken = 0;
  /** True while play() awaits ctx.resume(); a pause in that window cancels the pending start. */
  private pending = false;

  mode: MonitorMode = "original";
  reduction = 1;
  volume = 0.9;
  outputGainDb = 0;
  muted = false;
  preserveStereo = true;
  loop = false;
  loopRegion: [number, number] | null = null;

  private ensureContext(sampleRate: number): AudioContext {
    if (this.ctx && this.ctx.sampleRate === sampleRate) return this.ctx;
    this.ctx?.close().catch(() => {});
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate, latencyHint: "playback" });
    } catch {
      ctx = new AudioContext({ latencyHint: "playback" }); // browser resamples on the fly
    }
    this.ctx = ctx;
    this.origGain = ctx.createGain();
    this.drumsGain = ctx.createGain();
    this.master = ctx.createGain();
    // A 1-channel "explicit" node downmixes to mono; the destination upmixes it to both speakers.
    this.monoFold = new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit", channelInterpretation: "speakers" });
    this.origGain.connect(this.master);
    this.drumsGain.connect(this.master);
    this.monoFold.connect(ctx.destination);
    this.route();
    this.applyGains();
    return ctx;
  }

  private route() {
    if (!this.ctx) return;
    this.master.disconnect();
    this.master.connect(this.preserveStereo ? this.ctx.destination : this.monoFold);
  }

  load(original: { sampleRate: number; channels: Float32Array[] }) {
    this.stop();
    const ctx = this.ensureContext(original.sampleRate);
    this.original = toBuffer(ctx, original.sampleRate, original.channels);
    this.drums = null;
    this.mode = "original";
    this.loopRegion = null;
    this.startOffset = 0;
    this.applyGains();
    this.emit();
  }

  setDrums(drums: Float32Array[] | null, sampleRate: number) {
    if (!this.ctx) return;
    const wasPlaying = this._playing;
    const pos = this.position;
    if (wasPlaying) this.pauseInternal();
    this.drums = drums ? toBuffer(this.ctx, sampleRate, drums) : null;
    if (!this.drums) this.mode = "original";
    this.applyGains();
    this.startOffset = pos;
    if (wasPlaying) void this.play();
    this.emit();
  }

  get hasDrums() {
    return !!this.drums;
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

  private loopBounds(): [number, number] {
    return this.loopRegion ?? [0, this.duration];
  }

  setMode(mode: MonitorMode) {
    if (mode !== "original" && !this.drums) return;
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

  private applyGains() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const ramp = (g: AudioParam, v: number) => {
      g.cancelScheduledValues(t);
      g.setTargetAtTime(v, t, 0.012); // ~12 ms de-click ramp
    };
    const o = this.mode === "drums" ? 0 : 1;
    const d = this.mode === "original" ? 0 : this.mode === "drums" ? 1 : -this.reduction;
    ramp(this.origGain.gain, o);
    ramp(this.drumsGain.gain, this.drums ? d : 0);
    const out = this.muted ? 0 : this.volume * Math.pow(10, this.outputGainDb / 20);
    ramp(this.master.gain, out);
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
    if (this.drums) this.sources.push(make(this.drums, this.drumsGain));
    this.sources[0].onended = () => {
      if (this._playing && !this.loop) {
        this._playing = false;
        this.sources = [];
        this.startOffset = 0;
        this.emit();
      }
    };
    this.startCtxTime = when;
    this.startOffset = offset;
    this._playing = true;
    this.tick();
    this.emit();
  }

  private pauseInternal() {
    this.playToken++;
    const pos = this.position;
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
    this.original = this.drums = null;
    await this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

function toBuffer(ctx: AudioContext, sampleRate: number, channels: Float32Array[]): AudioBuffer {
  const buf = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
  channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  return buf;
}
