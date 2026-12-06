import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { detectTempo, detectTempoMono, downmixForTempo } from "@/lib/audio/tempo";
import { beatsInRange, changeMeter, fitTaps, gridFromTaps, makeClick, mixClicks, shiftDownbeat, withBeatsPerBar, withBpm } from "@/lib/audio/metronome";
import type { BeatGrid } from "@/types/tempo";

/** Deterministic PRNG so the synthetic signals are reproducible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function addKick(buf: Float32Array, sr: number, at: number, amp: number) {
  const n = Math.round(0.18 * sr);
  let phase = 0;
  for (let i = 0; i < n && at + i < buf.length; i++) {
    const t = i / sr;
    const f = 50 + 90 * Math.exp(-t / 0.03);
    phase += (2 * Math.PI * f) / sr;
    buf[at + i] += amp * Math.exp(-t / 0.06) * Math.sin(phase);
  }
}
function addClick(buf: Float32Array, sr: number, at: number, amp: number, r: () => number) {
  const n = Math.round(0.03 * sr);
  for (let i = 0; i < n && at + i < buf.length; i++) {
    const t = i / sr;
    buf[at + i] += amp * Math.exp(-t / 0.005) * (0.6 * Math.sin(2 * Math.PI * 2000 * t) + 0.4 * (r() * 2 - 1));
  }
}

/** Kick + click on downbeats, softer click on other beats, plus low-level noise. */
function beatTrack(bpm: number, firstBeat: number, seconds: number, sr = 44100, channels = 2, seed = 1): Float32Array[] {
  const r = rng(seed);
  const len = Math.round(seconds * sr);
  const mono = new Float32Array(len);
  for (let i = 0; i < len; i++) mono[i] = 0.003 * (r() * 2 - 1);
  const period = 60 / bpm;
  for (let k = 0; ; k++) {
    const t = firstBeat + k * period;
    if (t >= seconds) break;
    const at = Math.round(t * sr);
    if (k % 4 === 0) {
      addKick(mono, sr, at, 0.8);
      addClick(mono, sr, at, 0.3, r);
    } else addClick(mono, sr, at, 0.3, r);
  }
  return Array.from({ length: channels }, () => mono.slice());
}


/** Drum-kit grooves: a 16-slot pattern per bar of [kick, snare, hat] amplitudes, plus a bass line. */
function addSnare(b: Float32Array, sr: number, at: number, amp: number, r: () => number) {
  const n = Math.round(0.15 * sr);
  for (let i = 0; i < n && at + i < b.length; i++) {
    const t = i / sr;
    b[at + i] += amp * (0.5 * Math.exp(-t / 0.03) * Math.sin(2 * Math.PI * 190 * t) + 0.6 * Math.exp(-t / 0.05) * (r() * 2 - 1));
  }
}
function addHat(b: Float32Array, sr: number, at: number, amp: number, r: () => number) {
  const n = Math.round(0.04 * sr);
  let prev = 0;
  for (let i = 0; i < n && at + i < b.length; i++) {
    const w = r() * 2 - 1;
    b[at + i] += amp * 0.5 * Math.exp(-i / sr / 0.01) * (w - prev); // high-passed noise
    prev = w;
  }
}
type Pattern = (slot: number) => [number, number, number];
const GROOVE_START = 0.1;
function groove(bpm: number, seconds: number, pattern: Pattern, seed: number, sr = 44100): Float32Array[] {
  const r = rng(seed);
  const len = Math.round(seconds * sr);
  const m = new Float32Array(len);
  const bar = 240 / bpm, notes = [55, 65.4, 49, 73.4];
  for (let i = 0; i < len; i++) m[i] = 0.002 * (r() * 2 - 1) + 0.15 * Math.sin(2 * Math.PI * notes[Math.floor(i / sr / bar) % 4] * (i / sr));
  for (let k = 0; ; k++) {
    const t = GROOVE_START + (k * 15) / bpm;
    if (t >= seconds) break;
    const at = Math.round(t * sr);
    const [kk, ss, hh] = pattern(k % 16);
    if (kk) addKick(m, sr, at, kk);
    if (ss) addSnare(m, sr, at, ss, r);
    if (hh) addHat(m, sr, at, hh, r);
  }
  return [m, m.slice()];
}
/** Beat-phase error as a fraction of a beat (0 = on the beat, 0.5 = on the off-beat). */
function beatPhaseError(grid: { bpm: number; firstBeat: number }, firstBeat: number): number {
  const beat = 60 / grid.bpm;
  const f = ((((grid.firstBeat - firstBeat) / beat) % 1) + 1) % 1;
  return Math.min(f, 1 - f);
}

/** Phase error of a detected downbeat against the true downbeat, modulo one bar (seconds). */
function downbeatError(grid: BeatGrid, trueDownbeat: number, bpm: number): number {
  const bar = (60 / bpm) * 4;
  let d = (grid.firstBeat - trueDownbeat) % bar;
  if (d > bar / 2) d -= bar;
  if (d < -bar / 2) d += bar;
  return Math.abs(d);
}

function readWav16(file: string): { channels: Float32Array[]; sampleRate: number } {
  const b = fs.readFileSync(file);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a WAV");
  let off = 12, sampleRate = 0, nch = 0, bits = 0;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4);
    const size = dv.getUint32(off + 4, true);
    const body = off + 8;
    if (id === "fmt ") {
      nch = dv.getUint16(body + 2, true);
      sampleRate = dv.getUint32(body + 4, true);
      bits = dv.getUint16(body + 14, true);
    } else if (id === "data") {
      if (bits !== 16) throw new Error(`expected 16-bit PCM, got ${bits}`);
      const frames = Math.floor(size / (2 * nch));
      const channels = Array.from({ length: nch }, () => new Float32Array(frames));
      for (let i = 0; i < frames; i++) for (let c = 0; c < nch; c++) channels[c][i] = dv.getInt16(body + (i * nch + c) * 2, true) / 32768;
      return { channels, sampleRate };
    }
    off = body + size + (size & 1);
  }
  throw new Error("no data chunk");
}

describe("detectTempo", () => {
  const cases: Array<[number, number]> = [
    [80, 0.31],
    [95, 0.77],
    [110, 0.123],
    [128, 0.4],
    [140, 1.05],
    [174, 0.21],
  ];
  for (const [bpm, first] of cases) {
    it(`finds ${bpm} BPM, beat phase and downbeat`, () => {
      const grid = detectTempo(beatTrack(bpm, first, 30, 44100, 2, bpm), 44100)!;

      expect(Math.abs(grid.bpm - bpm)).toBeLessThanOrEqual(0.5);
      expect(downbeatError(grid, first, bpm)).toBeLessThanOrEqual(0.015);
      expect(grid.beatsPerBar).toBe(4);
      expect(grid.firstBeat).toBeGreaterThanOrEqual(0);
      expect(grid.firstBeat).toBeLessThan((60 / grid.bpm) * 4);
      expect(grid.confidence).toBeGreaterThan(0.5);
    });
  }

  it("does not depend on the downbeat being the first onset", () => {
    // Downbeats (kicks) at 0.9 s + 4k beats; the track starts with three plain clicks before.
    const bpm = 120, sr = 44100, r = rng(7);
    const len = 20 * sr;
    const mono = new Float32Array(len);
    for (let k = 0; k * 0.5 + 0.9 - 1.5 < 20; k++) {
      const t = 0.9 - 1.5 + k * 0.5;
      if (t < 0) continue;
      const at = Math.round(t * sr);
      if (k % 4 === 3) addKick(mono, sr, at, 0.8); // k = 3 -> t = 0.9 s
      addClick(mono, sr, at, 0.3, r);
    }
    const grid = detectTempo([mono], sr)!;
    expect(Math.abs(grid.bpm - bpm)).toBeLessThanOrEqual(0.5);
    expect(downbeatError(grid, 0.9, bpm)).toBeLessThanOrEqual(0.015);
  });

  it("works at 48 kHz and 22.05 kHz mono", () => {
    for (const sr of [48000, 22050]) {
      const grid = detectTempo(beatTrack(100, 0.2, 20, sr, 1), sr)!;
      expect(Math.abs(grid.bpm - 100)).toBeLessThanOrEqual(0.5);
      expect(downbeatError(grid, 0.2, 100)).toBeLessThanOrEqual(0.015);
    }
  });

  it("detects the fixture song (110 BPM, kick on beat 0 at t=0)", () => {
    const { channels, sampleRate } = readWav16(path.join(__dirname, "../fixtures/audio/song-44k-stereo.wav"));
    const grid = detectTempo(channels, sampleRate)!;

    expect(Math.abs(grid.bpm - 110)).toBeLessThanOrEqual(0.5);
    expect(downbeatError(grid, 0, 110)).toBeLessThanOrEqual(0.02);
  });

  it("reports no tempo (null, never a made-up grid) for silence, very short audio and empty input", () => {
    expect(detectTempo([new Float32Array(44100 * 10)], 44100)).toBeNull();
    expect(detectTempo([new Float32Array(8000 * 10)], 8000)).toBeNull();
    expect(detectTempo([new Float32Array(1000).fill(0.5)], 44100)).toBeNull();
    expect(detectTempo(beatTrack(120, 0.1, 2, 44100, 1), 44100)).toBeNull(); // 2 s: too short
    expect(detectTempo([], 44100)).toBeNull();
    expect(detectTempo([new Float32Array(0)], 44100)).toBeNull();
    expect(detectTempo([new Float32Array(44100 * 5)], 0)).toBeNull();
  });

  it("ignores stray NaN / Infinity samples instead of losing the tempogram", () => {
    const clean = beatTrack(120, 0.25, 20, 44100, 1)[0];
    const ref = detectTempo([clean], 44100)!;
    for (const bad of [NaN, Infinity, -Infinity]) {
      const x = clean.slice();
      x[5000] = bad;
      x[300000] = bad;
      const g = detectTempo([x], 44100)!;
      expect(g).not.toBeNull();
      expect(Math.abs(g.bpm - ref.bpm)).toBeLessThan(0.05);
      expect(Math.abs(g.firstBeat - ref.firstBeat)).toBeLessThan(0.005);
      expect(g.confidence).toBeCloseTo(ref.confidence, 1);
    }
    expect(detectTempo([new Float32Array(44100 * 10).fill(NaN)], 44100)).toBeNull();
  });

  it("reports no tempo for beatless audio: sustained tones, drones and white noise", () => {
    const sr = 44100;
    const tone = (f: number, rate: number, sec: number, amp: number) => new Float32Array(rate * sec).map((_, i) => amp * Math.sin((2 * Math.PI * f * i) / rate));
    expect(detectTempo([tone(440, sr, 30, 0.5)], sr)).toBeNull();
    expect(detectTempo([tone(1000, 48000, 30, 0.5)], 48000)).toBeNull();
    expect(detectTempo([tone(440, sr, 30, 0.01)], sr)).toBeNull();
    const drone = new Float32Array(sr * 30).map((_, i) => 0.2 * (Math.sin((2 * Math.PI * 110 * i) / sr) + Math.sin((2 * Math.PI * 165 * i) / sr) + Math.sin((2 * Math.PI * 220.5 * i) / sr)));
    expect(detectTempo([drone], sr)).toBeNull();
    const r = rng(3);
    expect(detectTempo([new Float32Array(sr * 15).map(() => 0.3 * (r() * 2 - 1))], sr)).toBeNull();
  });

  it("downmixForTempo + detectTempoMono equals detectTempo (what the app posts to the worker)", () => {
    const ch = beatTrack(118, 0.3, 20, 48000, 2, 5);
    const m = downmixForTempo(ch, 48000)!;
    expect(m.samples.length).toBeLessThan(ch[0].length / 8);
    expect(detectTempoMono(m.samples, m.sampleRate)).toEqual(detectTempo(ch, 48000));
    expect(downmixForTempo([], 44100)).toBeNull();
  });

  describe("octave and phase decisions on drum-kit grooves", () => {
    // Kick on 1, snare on 3, 8th-note hats: slow songs used to come out at double tempo.
    const halfTime: Pattern = (s) => [s === 0 ? 0.8 : 0, s === 8 ? 0.6 : 0, s % 2 === 0 ? 0.35 : 0];
    const backbeat: Pattern = (s) => [s === 0 || s === 8 ? 0.8 : 0, s === 4 || s === 12 ? 0.6 : 0, s % 2 === 0 ? 0.3 : 0];
    const fourOnFloor: Pattern = (s) => [s % 4 === 0 ? 0.8 : 0, s === 4 || s === 12 ? 0.5 : 0, s % 4 === 2 ? 0.35 : 0];
    const dnb: Pattern = (s) => [s === 0 || s === 10 ? 0.8 : 0, s === 4 || s === 12 ? 0.6 : 0, s % 2 === 0 ? 0.3 : 0];
    // Kick on 1, the "and" of 2 and the "a" of 4; snare on 3; loud off-beat hats, soft on-beat hats.
    const syncopated: Pattern = (s) => [s === 0 || s === 6 || s === 15 ? 0.8 : 0, s === 8 ? 0.6 : 0, s % 4 === 2 ? 0.5 : s % 4 === 0 ? 0.12 : 0];
    // One-drop reggae: kick + snare on 3, loud off-beat skank.
    const oneDrop: Pattern = (s) => [s === 8 ? 0.8 : 0, s === 8 ? 0.4 : 0, s % 4 === 2 ? 0.5 : 0];

    const cases: Array<[string, number, Pattern]> = [
      ["half-time 70", 70, halfTime],
      ["half-time 72", 72, halfTime],
      ["half-time 80", 80, halfTime],
      ["half-time 90", 90, halfTime],
      ["backbeat 70", 70, backbeat],
      ["backbeat 95", 95, backbeat],
      ["backbeat 140", 140, backbeat],
      ["backbeat 160", 160, backbeat],
      ["four-on-the-floor 128", 128, fourOnFloor],
      ["drum & bass 174", 174, dnb],
      ["syncopated 105", 105, syncopated],
      ["one-drop 76", 76, oneDrop],
    ];
    for (const [name, bpm, pattern] of cases) {
      it(`${name}: right tempo octave and on the beat`, () => {
        const g = detectTempo(groove(bpm, 40, pattern, bpm), 44100)!;
        expect(g).not.toBeNull();
        expect(Math.abs(g.bpm - bpm)).toBeLessThanOrEqual(0.5);
        expect(beatPhaseError(g, GROOVE_START)).toBeLessThan(0.05);
        expect(g.confidence).toBeGreaterThan(0.5);
      });
    }
  });

  describe("meter, downbeat and harder octave cases", () => {
    /** 3/4: kick on 1, snare on 2 and 3, hats on every 8th, a new bass note each bar. */
    function waltz(bpm: number, seconds: number, seed: number, sr = 44100): Float32Array[] {
      const r = rng(seed);
      const m = new Float32Array(Math.round(seconds * sr));
      const beat = 60 / bpm, notes = [55, 73.4, 65.4, 49];
      for (let i = 0; i < m.length; i++) m[i] = 0.002 * (r() * 2 - 1) + 0.15 * Math.sin(2 * Math.PI * notes[Math.floor((i / sr - GROOVE_START) / (3 * beat) + 1e-9) & 3] * (i / sr));
      for (let k = 0; ; k++) {
        const t = GROOVE_START + (k * beat) / 2;
        if (t >= seconds) break;
        const at = Math.round(t * sr), slot = k % 6;
        if (slot === 0) addKick(m, sr, at, 0.8);
        if (slot === 2 || slot === 4) addSnare(m, sr, at, 0.45, r);
        addHat(m, sr, at, slot % 2 ? 0.2 : 0.3, r);
      }
      return [m, m.slice()];
    }
    const barError = (g: BeatGrid, down: number) => {
      const bar = (60 / g.bpm) * g.beatsPerBar;
      const d = ((((g.firstBeat - down) % bar) + bar) % bar);
      return Math.min(d, bar - d);
    };

    for (const bpm of [96, 132, 160]) {
      it(`waltz ${bpm}: 3 beats per bar with the accent on beat 1`, () => {
        const g = detectTempo(waltz(bpm, 40, bpm), 44100)!;
        expect(g).not.toBeNull();
        expect(Math.abs(g.bpm - bpm)).toBeLessThanOrEqual(0.5);
        expect(g.beatsPerBar).toBe(3);
        expect(barError(g, GROOVE_START)).toBeLessThanOrEqual(0.03);
      });
    }

    /** Adds a chord (3 upper harmonics of a new root each bar, changing on the downbeat). */
    function withChords(ch: Float32Array[], bpm: number, sr = 44100): Float32Array[] {
      const bar = 240 / bpm, roots = [55, 65.4, 49, 73.4];
      return ch.map((c) => c.map((v, i) => {
        const t = i / sr, n = roots[Math.floor(Math.max(0, t - GROOVE_START) / bar) % 4];
        return v + 0.05 * (Math.sin(2 * Math.PI * 4 * n * t) + Math.sin(2 * Math.PI * 5 * n * t) + Math.sin(2 * Math.PI * 6 * n * t));
      }));
    }

    // Kick on 1 and 3 and snare on 2 and 4 alone cannot tell beat 1 from beat 3; the chord change can.
    // (Drums plus one held bass note per bar is not enough: on GTZAN, scoring a bass change on a
    // beat as evidence for beat 1 lowered the downbeat F-measure, since bass lines often move on 3.)
    it("4/4 grooves with chords stay in 4 with the downbeat on the chord change", () => {
      const backbeat: Pattern = (s) => [s === 0 || s === 8 ? 0.8 : 0, s === 4 || s === 12 ? 0.6 : 0, s % 2 === 0 ? 0.3 : 0];
      for (const bpm of [80, 92, 110, 128, 150, 170]) {
        const g = detectTempo(withChords(groove(bpm, 40, backbeat, bpm + 1), bpm), 44100)!;
        expect(g.beatsPerBar).toBe(4);
        expect(Math.abs(g.bpm - bpm)).toBeLessThanOrEqual(0.5);
        expect(barError(g, GROOVE_START)).toBeLessThanOrEqual(0.03);
      }
    });

    it("short audio is never called 3/4 on too little evidence", () => {
      const backbeat: Pattern = (s) => [s === 0 || s === 8 ? 0.8 : 0, s === 4 || s === 12 ? 0.6 : 0, s % 2 === 0 ? 0.3 : 0];
      const g = detectTempo(groove(120, 6, backbeat, 7), 44100)!;
      expect(g.beatsPerBar).toBe(4);
    });

    it("four-on-the-floor at 95 BPM is not doubled", () => {
      const fourOnFloor: Pattern = (s) => [s % 4 === 0 ? 0.8 : 0, s === 4 || s === 12 ? 0.5 : 0, s % 4 === 2 ? 0.35 : 0];
      const g = detectTempo(groove(95, 40, fourOnFloor, 95), 44100)!;
      expect(Math.abs(g.bpm - 95)).toBeLessThanOrEqual(0.5);
    });

    // Driving rock: distorted power-chord chugs on every 8th note, as loud as the drums, so the
    // off-beats are as strong as the beats. That used to read as a click track at half the tempo
    // (95 -> 190, 105 -> 210, 115 -> 230), like GTZAN rock 98 (110.6 -> 221) and 15 (105 -> 209).
    it("driving 8th-note rock with guitar chugs as loud as the drums is not doubled", () => {
      /** A palm-muted power chord (root, fifth, octave; saw waves through a soft clipper). */
      const addChug = (b: Float32Array, sr: number, at: number, amp: number, f: number, dur: number) => {
        const n = Math.round(dur * sr);
        for (let i = 0; i < n && at + i < b.length; i++) {
          const t = i / sr;
          let s = 0;
          for (const m of [1, 1.5, 2]) s += ((f * m * t) % 1) * 2 - 1;
          b[at + i] += amp * Math.tanh(4 * s) * Math.exp(-t / 0.08) * Math.min(1, t / 0.002);
        }
      };
      const rock = (bpm: number, kick: (slot: number) => boolean, sr = 44100) => {
        const r = rng(bpm);
        const m = new Float32Array(Math.round(40 * sr));
        const roots = [82.4, 110, 98, 73.4]; // E2 A2 G2 D2, a chord per bar
        for (let i = 0; i < m.length; i++) m[i] = 0.002 * (r() * 2 - 1);
        for (let k = 0; ; k++) {
          const t = GROOVE_START + (k * 15) / bpm;
          if (t >= 40) break;
          const at = Math.round(t * sr), s = k % 16;
          if (kick(s)) addKick(m, sr, at, 0.8);
          if (s === 4 || s === 12) addSnare(m, sr, at, 0.6, r);
          if (s % 2 === 0) {
            addHat(m, sr, at, 0.3, r);
            addChug(m, sr, at, 0.3, roots[Math.floor(k / 16) % 4], 30 / bpm);
          }
        }
        return [m];
      };
      const everyBeat = (s: number) => s % 4 === 0;
      const oneAndThree = (s: number) => s === 0 || s === 8;
      for (const [bpm, kick] of [[95, everyBeat], [105, everyBeat], [115, everyBeat], [95, oneAndThree], [100, oneAndThree]] as const) {
        const g = detectTempo(rock(bpm, kick), 44100)!;
        expect(Math.abs(g.bpm - bpm)).toBeLessThanOrEqual(0.5);
        expect(beatPhaseError(g, GROOVE_START)).toBeLessThan(0.05);
        expect(g.beatsPerBar).toBe(4);
      }
    });

    // Identical kicks on every beat carry no meter. When the beat period is near a whole number
    // of frames / 3 (120 and 150 BPM at 48 kHz, 100 and 124 at 44.1 kHz) the kicks fall on the
    // frame grid at 3 recurring sub-frame offsets, and the few % of ripple that leaves in the
    // per-beat envelope peaks used to read as a 3-beat bar.
    it("kicks on every beat and four-on-the-floor stay in 4 at frame-aligned periods", () => {
      const fourOnFloor: Pattern = (s) => [s % 4 === 0 ? 0.8 : 0, s === 4 || s === 12 ? 0.5 : 0, s % 4 === 2 ? 0.35 : 0];
      const kicks = (bpm: number, sec: number, sr: number) => {
        const r = rng(3);
        const m = new Float32Array(Math.round(sec * sr));
        for (let i = 0; i < m.length; i++) m[i] = 0.002 * (r() * 2 - 1);
        for (let t = GROOVE_START; t < sec; t += 60 / bpm) addKick(m, sr, Math.round(t * sr), 0.8);
        return [m];
      };
      for (const [sr, bpm] of [[48000, 120], [48000, 150], [44100, 100], [44100, 124]]) {
        const k = detectTempo(kicks(bpm, 45, sr), sr)!;
        expect(Math.abs(k.bpm - bpm)).toBeLessThanOrEqual(0.5);
        expect(k.beatsPerBar).toBe(4);
        expect(detectTempo(groove(bpm, 45, fourOnFloor, bpm, sr), sr)!.beatsPerBar).toBe(4);
      }
    });

    it("the same groove shifted by a few ms gives the same tempo and meter", () => {
      const backbeat: Pattern = (s) => [s === 0 || s === 8 ? 0.8 : 0, s === 4 || s === 12 ? 0.6 : 0, s % 2 === 0 ? 0.3 : 0];
      const halfTime: Pattern = (s) => [s === 0 ? 0.8 : 0, s === 8 ? 0.6 : 0, s % 2 === 0 ? 0.35 : 0];
      for (const [bpm, pattern] of [[95, backbeat], [140, backbeat], [72, halfTime]] as const) {
        const [x] = groove(bpm, 30, pattern, bpm);
        const ref = detectTempo([x], 44100)!;
        for (const ms of [1, 5, 26]) {
          const n = Math.round((ms / 1000) * 44100);
          const y = new Float32Array(x.length + n);
          y.set(x, n);
          const g = detectTempo([y], 44100)!;
          expect(Math.abs(g.bpm - ref.bpm)).toBeLessThanOrEqual(0.1);
          expect(g.beatsPerBar).toBe(ref.beatsPerBar);
          // The grid moves with the audio.
          const d = (((g.firstBeat - n / 44100 - ref.firstBeat) % (60 / g.bpm)) + 60 / g.bpm) % (60 / g.bpm);
          expect(Math.min(d, 60 / g.bpm - d)).toBeLessThan(0.01);
        }
      }
    });

    it("a slow sine sweep has no tempo", () => {
      const sr = 44100, sec = 30;
      const x = new Float32Array(sr * sec);
      let ph = 0;
      for (let i = 0; i < x.length; i++) {
        ph += (2 * Math.PI * 100 * Math.pow(20, i / x.length)) / sr; // 100 Hz -> 2 kHz, exponential
        x[i] = 0.3 * Math.sin(ph);
      }
      expect(detectTempo([x], sr)).toBeNull();
    });
  });

  it("analyses a 4-minute 44.1 kHz stereo song quickly", () => {
    const ch = beatTrack(123, 0.05, 240, 44100, 2, 11);
    detectTempo(beatTrack(123, 0.05, 10, 44100, 2, 12), 44100); // warm up the JIT
    const t0 = performance.now();
    const grid = detectTempo(ch, 44100)!;
    const ms = performance.now() - t0;
    console.log(`detectTempo: 4-minute 44.1 kHz stereo in ${ms.toFixed(0)} ms -> ${grid.bpm} BPM`);
    expect(Math.abs(grid.bpm - 123)).toBeLessThanOrEqual(0.5);
    expect(downbeatError(grid, 0.05, 123)).toBeLessThanOrEqual(0.015);
    expect(ms).toBeLessThan(1500); // generous for slow CI; typically well under 300 ms
  });
});

describe("metronome", () => {
  const grid: BeatGrid = { bpm: 120, firstBeat: 0.25, beatsPerBar: 4, confidence: 1 };

  it("beatsInRange is half-open, starts at t >= 0 and accents downbeats", () => {
    const b = beatsInRange(grid, 0, 2.25);
    expect(b.map((x) => x.time)).toEqual([0.25, 0.75, 1.25, 1.75]);
    expect(b.map((x) => x.accent)).toEqual([true, false, false, false]);
    const c = beatsInRange(grid, 2.25, 3);
    expect(c.map((x) => x.time)).toEqual([2.25, 2.75]);
    expect(c[0].accent).toBe(true);
    // beat k = -1 would be at -0.25: never returned
    expect(beatsInRange(grid, -5, 0.3).map((x) => x.time)).toEqual([0.25]);
    expect(beatsInRange(grid, 1, 1)).toEqual([]);
    // grid with a downbeat late in the bar: earlier (non-accented) beats before it are still returned
    const g2: BeatGrid = { bpm: 120, firstBeat: 1.6, beatsPerBar: 4, confidence: 1 };
    const d = beatsInRange(g2, 0, 2);
    expect(d.map((x) => +x.time.toFixed(6))).toEqual([0.1, 0.6, 1.1, 1.6]);
    expect(d.map((x) => x.accent)).toEqual([false, false, false, true]);
  });

  it("withBpm clamps and keeps the downbeat anchored", () => {
    const g = withBpm(grid, 100);
    expect(g.bpm).toBe(100);
    expect(g.firstBeat).toBeCloseTo(0.25, 9);
    expect(withBpm(grid, 10).bpm).toBe(30);
    expect(withBpm(grid, 1000).bpm).toBe(300);
    expect(withBpm(grid, Number.NaN).bpm).toBe(120);
    // at 300 BPM the bar is 0.8 s: a downbeat at 1.7 s is re-normalised to 0.1 s (same position mod bar)
    const late = withBpm({ ...grid, firstBeat: 1.7 }, 300);
    expect(late.firstBeat).toBeCloseTo(0.1, 9);
    expect(beatsInRange(late, 1.6, 1.8).find((b) => Math.abs(b.time - 1.7) < 1e-9)?.accent).toBe(true);
  });

  it("fitTaps fits BPM and phase by least squares without rounding", () => {
    const beat = 60 / 97.3;
    const taps = [0, 1, 2, 3, 4, 5].map((i) => 12.5 + i * beat + (i % 2 ? 0.004 : -0.004));
    const f = fitTaps(taps)!;
    expect(f.bpm).toBeCloseTo(97.3, 0);
    expect(Math.abs(f.bpm - 97.3)).toBeLessThan(0.5);
    expect(f.t0).toBeCloseTo(12.5, 1);
    expect(fitTaps([1])).toBeNull();
    expect(fitTaps([1, 1, 2])).toBeNull();
  });

  it("gridFromTaps puts the beats on taps made mid-song and keeps the downbeat's bar position", () => {
    const base: BeatGrid = { bpm: 120.4, firstBeat: 0.1, beatsPerBar: 4, confidence: 0.8 };
    // The true tempo is 120.0 with beats at 0.3 + k * 0.5; the user taps 8 beats from 150 s.
    const taps = Array.from({ length: 8 }, (_, i) => 150.3 + i * 0.5);
    const g = gridFromTaps(taps, base)!;
    expect(g.bpm).toBeCloseTo(120, 6);
    // Every tap lands on a beat of the new grid.
    const beats = beatsInRange(g, 149, 155).map((b) => b.time);
    for (const t of taps) expect(Math.min(...beats.map((b) => Math.abs(b - t)))).toBeLessThan(1e-6);
    // The downbeat stays where the old grid had it near the taps (within half a beat).
    const oldDown = beatsInRange(base, 150, 154).find((b) => b.accent)!.time;
    const newDown = beatsInRange(g, 150, 154).find((b) => b.accent)!.time;
    expect(Math.abs(newDown - oldDown)).toBeLessThanOrEqual(0.25 + 1e-9);
    expect(g.firstBeat).toBeGreaterThanOrEqual(0);
    expect(g.firstBeat).toBeLessThan(2);
    // Without a base grid the first tap is the downbeat.
    const m = gridFromTaps([3.2, 3.8, 4.4, 5.0], null)!;
    expect(m.bpm).toBeCloseTo(100, 6);
    expect(beatsInRange(m, 3, 4).find((b) => Math.abs(b.time - 3.2) < 1e-6)?.accent).toBe(true);
  });

  it("withBeatsPerBar changes the meter and keeps the BPM and the downbeat", () => {
    const g: BeatGrid = { bpm: 120, firstBeat: 1.7, beatsPerBar: 4, confidence: 0.8 };
    const w = withBeatsPerBar(g, 3);
    expect(w.beatsPerBar).toBe(3);
    expect(w.bpm).toBe(120);
    expect(w.confidence).toBe(0.8);
    expect(w.firstBeat).toBeCloseTo(0.2, 9); // 1.7 s mod a 1.5 s bar: same downbeat, normalised
    expect(withBeatsPerBar(g, 4)).toBe(g);
    // The anchor picks which downbeat survives: the one of the bar containing it.
    const accents = (x: BeatGrid, from: number, to: number) => beatsInRange(x, from, to).filter((b) => b.accent).map((b) => +b.time.toFixed(6));
    expect(accents(withBeatsPerBar(g, 3, 6.5), 5, 7)).toContain(5.7); // 4/4 downbeats 1.7, 3.7, 5.7, 7.7
    expect(accents(withBeatsPerBar(g, 3, 7.69), 5, 7)).toContain(5.7);
    expect(accents(withBeatsPerBar(g, 3, 7.7), 7, 9)).toContain(7.7);
  });

  it("changeMeter: 4/4 -> 3/4 -> 4/4 restores the original downbeat", () => {
    const g: BeatGrid = { bpm: 120, firstBeat: 1.7, beatsPerBar: 4, confidence: 0.8 };
    const a = changeMeter(g, 3, 0, null);
    expect(a.grid.beatsPerBar).toBe(3);
    const b = changeMeter(a.grid, 4, 0, a.undo);
    expect(b.grid).toBe(g); // withBeatsPerBar alone would give firstBeat 0.2: a beat early
    expect(b.undo).toBeNull();
    // An edit in between (here the BPM) means there is nothing to restore.
    const edited = withBpm(a.grid, 100);
    const c = changeMeter(edited, 4, 0, a.undo);
    expect(c.grid.beatsPerBar).toBe(4);
    expect(c.grid.bpm).toBe(100);
    // Pressing the current meter changes nothing.
    expect(changeMeter(g, 4, 0, null).grid).toBe(g);
  });

  it("shiftDownbeat moves the accent by whole beats", () => {
    expect(shiftDownbeat(grid, 1).firstBeat).toBeCloseTo(0.75, 9);
    expect(shiftDownbeat(grid, -1).firstBeat).toBeCloseTo(1.75, 9);
    expect(shiftDownbeat(grid, 4).firstBeat).toBeCloseTo(0.25, 9);
    const g = shiftDownbeat(grid, 2);
    expect(beatsInRange(g, 0, 2).filter((b) => b.accent).map((b) => b.time)).toEqual([1.25]);
  });

  it("makeClick is short, peaks at 0.9, starts/ends at 0 and has no DC", () => {
    for (const accent of [true, false]) {
      const c = makeClick(44100, accent);
      expect(c.length).toBe(Math.round(0.035 * 44100));
      let peak = 0, sum = 0;
      for (const v of c) { peak = Math.max(peak, Math.abs(v)); sum += v; }
      expect(peak).toBeCloseTo(0.9, 5);
      expect(c[0]).toBe(0);
      expect(c[c.length - 1]).toBe(0);
      expect(Math.abs(sum / c.length)).toBeLessThan(1e-6);
    }
    // accent is higher pitched: count zero crossings
    const zc = (c: Float32Array) => { let z = 0; for (let i = 1; i < c.length; i++) if ((c[i - 1] < 0) !== (c[i] < 0)) z++; return z; };
    expect(zc(makeClick(48000, true))).toBeGreaterThan(zc(makeClick(48000, false)));
  });

  it("mixClicks adds clicks sample-accurately and stays in bounds", () => {
    const sr = 1000; // 1 kHz keeps the arithmetic obvious: beat at 0.25 s = sample 250
    const g: BeatGrid = { bpm: 120, firstBeat: 0.25, beatsPerBar: 4, confidence: 1 };
    const accent = makeClick(sr, true), normal = makeClick(sr, false);
    const a = new Float32Array(1000), b = new Float32Array(1000);
    mixClicks([a, b], sr, g, 0.5);
    for (let j = 0; j < accent.length; j++) expect(a[250 + j]).toBeCloseTo(accent[j] * 0.5, 6);
    for (let j = 0; j < normal.length; j++) expect(a[750 + j]).toBeCloseTo(normal[j] * 0.5, 6);
    expect(Array.from(b)).toEqual(Array.from(a));
    expect(a.slice(0, 250).every((v) => v === 0)).toBe(true);

    // A window starting mid-click gets the click's tail at offset 0; the existing signal is kept.
    const w = new Float32Array(100).fill(0.1);
    mixClicks([w], sr, g, 1, 260);
    for (let j = 0; j < accent.length - 10; j++) expect(w[j]).toBeCloseTo(0.1 + accent[10 + j], 6);
    expect(w[90]).toBeCloseTo(0.1, 6);

    // Click that starts near the end is cut at the buffer end (no throw, no out-of-bounds write).
    const e = new Float32Array(255);
    expect(() => mixClicks([e], sr, g, 1)).not.toThrow();
    expect(e.length).toBe(255);
    expect(e[251]).toBeCloseTo(accent[1], 6);

    // gain 0 is a no-op
    const z = new Float32Array(1000);
    mixClicks([z], sr, g, 0);
    expect(z.every((v) => v === 0)).toBe(true);
  });
});
