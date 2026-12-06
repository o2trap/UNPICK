/**
 * Beat-following metronome: the detector's beat map on drifting tempo, its absence on steady
 * music, and the metronome edits on mapped grids.
 */
import { describe, expect, it } from "vitest";
import { detectTempo } from "@/lib/audio/tempo";
import { beatsInRange, changeMeter, displayBpm, gridFromTaps, mixClicks, scaleTempo, shiftDownbeat, withBeatsPerBar, withBpm } from "@/lib/audio/metronome";
import type { BeatGrid } from "@/types/tempo";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Beat times (s) for a tempo curve bpm(t), by stepping one beat at a time. */
function beatTimes(bpmAt: (t: number) => number, seconds: number, first = 0.3): number[] {
  const out: number[] = [];
  for (let t = first; t < seconds; ) {
    out.push(t);
    // midpoint rule: the interval at the tempo half a beat later
    const half = 30 / bpmAt(t);
    t += 60 / bpmAt(t + half);
  }
  return out;
}

/** A rock-ish groove on the given beats: kick on 1 and 3, snare on 2 and 4, hats (on 8ths if `eighths`), noise. */
function groove(beats: number[], seconds: number, sr = 22050, seed = 3, eighths = true): Float32Array {
  const r = rng(seed);
  const x = new Float32Array(Math.round(seconds * sr));
  for (let i = 0; i < x.length; i++) x[i] = 0.002 * (r() * 2 - 1);
  const kick = (at: number, amp: number) => {
    let ph = 0;
    for (let i = 0; i < 0.18 * sr && at + i < x.length; i++) {
      const t = i / sr;
      ph += (2 * Math.PI * (50 + 90 * Math.exp(-t / 0.03))) / sr;
      x[at + i] += amp * Math.exp(-t / 0.06) * Math.sin(ph);
    }
  };
  const snare = (at: number, amp: number) => {
    for (let i = 0; i < 0.15 * sr && at + i < x.length; i++) {
      const t = i / sr;
      x[at + i] += amp * (0.5 * Math.exp(-t / 0.03) * Math.sin(2 * Math.PI * 190 * t) + 0.6 * Math.exp(-t / 0.05) * (r() * 2 - 1));
    }
  };
  const hat = (at: number, amp: number) => {
    for (let i = 0; i < 0.04 * sr && at + i < x.length; i++) x[at + i] += amp * Math.exp(-i / sr / 0.008) * (r() * 2 - 1);
  };
  beats.forEach((t, k) => {
    const at = Math.round(t * sr);
    if (k % 2 === 0) kick(at, 0.7);
    else snare(at, 0.5);
    hat(at, 0.12);
    if (eighths && k + 1 < beats.length) hat(Math.round(((t + beats[k + 1]) / 2) * sr), 0.08);
  });
  return x;
}

/** Largest distance (s) from each true beat in [from, to) to the nearest click, and the click count there. */
function worstMiss(grid: BeatGrid, truth: number[], from: number, to: number): { worst: number; clicks: number; beats: number } {
  const clicks = beatsInRange(grid, from - 1, to + 1).map((b) => b.time);
  let worst = 0, beats = 0;
  for (const t of truth) {
    if (t < from || t >= to) continue;
    beats++;
    let d = Infinity;
    for (const c of clicks) d = Math.min(d, Math.abs(c - t));
    worst = Math.max(worst, d);
  }
  return { worst, clicks: beatsInRange(grid, from, to).length, beats };
}

describe("beat map (detector)", () => {
  it("follows a ramp from 100 to 110 BPM: every click within 25 ms of the beat", () => {
    const sec = 90;
    const truth = beatTimes((t) => 100 + (10 * t) / sec, sec);
    const g = detectTempo([groove(truth, sec, 22050, 3, false)], 22050);
    expect(g).not.toBeNull();
    expect(g!.beats).toBeDefined();
    expect(g!.bpm).toBeGreaterThan(102);
    expect(g!.bpm).toBeLessThan(108);
    // Shown tempo: the median of the map, i.e. the tempo at mid-song (105 BPM).
    expect(Math.abs(displayBpm(g!) - 105)).toBeLessThan(1);
    const r = worstMiss(g!, truth, 2, sec - 2);
    expect(r.worst).toBeLessThan(0.025);
    expect(r.clicks).toBe(r.beats);
  });

  it("follows a sinusoidal ±2% tempo drift: every click within 25 ms of the beat", () => {
    const sec = 90;
    const truth = beatTimes((t) => 120 * (1 + 0.02 * Math.sin((2 * Math.PI * t) / 20)), sec);
    const g = detectTempo([groove(truth, sec, 22050, 5)], 22050);
    expect(g?.beats).toBeDefined();
    const r = worstMiss(g!, truth, 2, sec - 2);
    expect(r.worst).toBeLessThan(0.025);
    expect(r.clicks).toBe(r.beats);
  });

  it("keeps the plain constant grid (or a map within 3 ms of it) on a steady 120 BPM groove", () => {
    const sec = 60;
    const truth = beatTimes(() => 120, sec);
    const g = detectTempo([groove(truth, sec, 22050, 7)], 22050)!;
    expect(Math.abs(g.bpm - 120)).toBeLessThan(0.05);
    const constant: BeatGrid = { bpm: g.bpm, firstBeat: g.firstBeat, beatsPerBar: g.beatsPerBar, confidence: 0 };
    if (g.beats) {
      const a = beatsInRange(g, 0, sec), b = beatsInRange(constant, 0, sec);
      expect(a.length).toBe(b.length);
      for (let i = 0; i < a.length; i++) expect(Math.abs(a[i].time - b[i].time)).toBeLessThan(0.003);
    }
    expect(worstMiss(g, truth, 2, sec - 2).worst).toBeLessThan(0.02);
  });
});

/** A hand-made mapped grid: beats drifting around 100 BPM, downbeat on beats[1]. */
function mapped(): BeatGrid {
  const beats: number[] = [];
  for (let i = 0; i < 40; i++) beats.push(1 + i * 0.6 + 0.05 * Math.sin(i / 4));
  return { bpm: 100, firstBeat: 1.6, beatsPerBar: 4, confidence: 0.8, beats, downbeatIndex: 1 };
}

describe("metronome on a mapped grid", () => {
  it("beatsInRange plays the map's beats, accents every 4th from downbeatIndex, and continues at 60/bpm outside it", () => {
    const g = mapped();
    const b = g.beats!;
    const inside = beatsInRange(g, b[0], b[b.length - 1] + 1e-9);
    expect(inside.map((x) => x.time)).toEqual(b);
    expect(inside.filter((x) => x.accent).map((x) => x.time)).toEqual(b.filter((_, i) => i % 4 === 1));
    // Before the map: one period (0.6 s) back from beats[0]; index -1 is not a downbeat (1 - 4 = -3).
    expect(beatsInRange(g, 0, b[0])).toEqual([{ time: b[0] - 0.6, accent: false }]);
    const after = beatsInRange(g, b[39] + 1e-9, b[39] + 2.5);
    expect(after.map((x) => x.time)).toEqual([1, 2, 3, 4].map((k) => b[39] + k * 0.6));
    // The count carries on past the map: indices 40..43, downbeat where (i - 1) % 4 === 0, i.e. 41.
    expect(after.map((x) => x.accent)).toEqual([false, true, false, false]);
    // Half-open windows that tile time never repeat or drop a beat.
    const tiled = [0, 3.3, 7.1, 20, 30].flatMap((t, i, a) => beatsInRange(g, t, a[i + 1] ?? 40));
    expect(tiled).toEqual(beatsInRange(g, 0, 40));
  });

  it("displayBpm is the map's median tempo (the BPM itself without a map)", () => {
    const g = mapped();
    expect(displayBpm(g)).toBeCloseTo(100, 0);
    const steps = [0.5, 0.5, 0.7, 0.5, 0.9];
    const beats = steps.reduce<number[]>((a, d) => [...a, a[a.length - 1] + d], [1]);
    expect(displayBpm({ ...g, beats })).toBeCloseTo(120, 9); // median interval 0.5 s
    expect(displayBpm({ bpm: 93.5, firstBeat: 0, beatsPerBar: 4, confidence: 0 })).toBe(93.5);
  });

  it("shiftDownbeat moves the accent along the map's beats", () => {
    const g = mapped();
    expect(shiftDownbeat(g, 1).downbeatIndex).toBe(2);
    expect(shiftDownbeat(g, -2).downbeatIndex).toBe(3);
    expect(shiftDownbeat(g, 1).beats).toBe(g.beats);
    const acc = beatsInRange(shiftDownbeat(g, 1), 0, 30).filter((x) => x.accent).map((x) => x.time);
    expect(acc[0]).toBe(g.beats![2]);
  });

  it("meter changes keep the map and the downbeat of the bar at the anchor; switching back restores it", () => {
    const g = mapped();
    const b = g.beats!;
    const anchor = b[14] + 0.1; // bar of beats 13..16 (downbeats at 1, 5, 9, 13)
    const g3 = withBeatsPerBar(g, 3, anchor);
    expect(g3.beats).toBe(b);
    expect(g3.beatsPerBar).toBe(3);
    const acc = beatsInRange(g3, 0, 40).filter((x) => x.accent).map((x) => x.time);
    expect(acc).toContain(b[13]);
    expect(acc).toContain(b[16]);
    const r1 = changeMeter(g, 3, anchor, null);
    const r2 = changeMeter(r1.grid, 4, anchor, r1.undo);
    expect(r2.grid).toBe(g);
  });

  it("½× keeps every other beat (the downbeats' half), 2× inserts midpoints; downbeats stay put", () => {
    const g = mapped();
    const b = g.beats!;
    const half = scaleTempo(g, 0.5);
    expect(half.bpm).toBe(50);
    expect(half.beats).toEqual(b.filter((_, i) => i % 2 === 1));
    const dbl = scaleTempo(g, 2);
    expect(dbl.bpm).toBe(200);
    expect(dbl.beats!.length).toBe(2 * b.length - 1);
    expect(dbl.beats![3]).toBeCloseTo((b[1] + b[2]) / 2, 12);
    const downs = (x: BeatGrid) => beatsInRange(x, b[0], b[b.length - 1]).filter((y) => y.accent).map((y) => y.time);
    // Same meter: 2x accents every 2 old beats, ½x every 8; each set contains the old downbeat b[1].
    expect(downs(dbl)).toContain(b[1]);
    expect(downs(dbl)).toContain(b[3]);
    expect(downs(half)).toContain(b[1]);
    expect(downs(half)).toContain(b[9]);
    // Doubling then halving gives the original map back.
    expect(scaleTempo(dbl, 0.5).beats).toEqual(b);
    expect(scaleTempo(dbl, 0.5).downbeatIndex).toBe(1);
  });

  it("a typed BPM or taps drop the map; the typed grid keeps a mapped downbeat's bar position", () => {
    const g = mapped();
    const typed = withBpm(g, 100);
    expect(typed.beats).toBeUndefined();
    expect(typed.downbeatIndex).toBeUndefined();
    // The accents of the new constant grid line up with a mapped downbeat mid-map.
    const mid = g.beats![21]; // index 21: (21 - 1) % 4 === 0, a downbeat
    expect(beatsInRange(typed, mid - 0.01, mid + 0.01)).toEqual([{ time: expect.closeTo(mid, 9), accent: true }]);
    const taps = [10, 10.6, 11.2, 11.8, 12.4];
    const tapped = gridFromTaps(taps, g)!;
    expect(tapped.beats).toBeUndefined();
    expect(tapped.bpm).toBeCloseTo(100, 6);
  });

  it("mixClicks renders the map's beats sample-accurately", () => {
    const g = mapped();
    const sr = 8000;
    const ch = new Float32Array(sr * 30);
    mixClicks([ch], sr, g, 1);
    for (const t of g.beats!.filter((x) => x < 29)) {
      const at = Math.round(t * sr);
      expect(ch[at]).toBe(0); // clicks start at 0
      let peak = 0;
      for (let i = at; i < at + 40; i++) peak = Math.max(peak, Math.abs(ch[i]));
      expect(peak).toBeGreaterThan(0.3);
      expect(Math.abs(ch[at - 1])).toBeLessThan(1e-6);
    }
  });
});
