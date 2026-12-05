import { describe, expect, it } from "vitest";
import { clicksInWindow, type PlaybackTiming } from "@/lib/audio/playback-engine";
import type { BeatGrid } from "@/types/tempo";

const grid: BeatGrid = { bpm: 120, firstBeat: 0.1, beatsPerBar: 4, confidence: 1 }; // beats at 0.1 + 0.5k

/** Run the look-ahead scheduler over [from, to) in uneven steps, like a jittery setInterval. */
function simulate(t: PlaybackTiming, from: number, to: number, g = grid) {
  const out = [];
  let h = from;
  let i = 0;
  while (h < to) {
    const next = Math.min(to, h + [0.12, 0.037, 0.2, 0.0251][i++ % 4]);
    out.push(...clicksInWindow(g, t, h, next));
    h = next;
  }
  return out;
}

describe("metronome look-ahead scheduling", () => {
  it("maps song beats to context time from the playback start", () => {
    const t: PlaybackTiming = { startCtxTime: 10, startOffset: 1.0, duration: 30, loop: null };
    const c = simulate(t, 10, 12);
    expect(c.map((x) => x.songTime)).toEqual([1.1, 1.6, 2.1, 2.6].map((v) => expect.closeTo(v, 9) as unknown as number));
    for (const x of c) expect(x.when).toBeCloseTo(10 + (x.songTime - 1.0), 9);
    expect(c.map((x) => x.accent)).toEqual([false, false, true, false]); // 2.1 = 0.1 + 4 beats
  });

  it("never schedules a beat twice and misses none across tiled windows", () => {
    const t: PlaybackTiming = { startCtxTime: 3.33, startOffset: 0, duration: 60, loop: null };
    const c = simulate(t, 3.33, 3.33 + 20);
    expect(c.length).toBe(40);
    expect(new Set(c.map((x) => x.when.toFixed(9))).size).toBe(40);
  });

  it("ignores time before the playback start and beats past the end of the song", () => {
    const t: PlaybackTiming = { startCtxTime: 5, startOffset: 9.0, duration: 10, loop: null };
    const c = clicksInWindow(grid, t, 0, 20);
    expect(c.map((x) => x.songTime)).toEqual([9.1, 9.6]);
  });

  it("wraps beats around a loop region and only plays beats inside it", () => {
    // Loop [2.0, 3.2): beats inside are 2.1, 2.6, 3.1. Start mid-loop at 2.9.
    const t: PlaybackTiming = { startCtxTime: 100, startOffset: 2.9, duration: 30, loop: [2.0, 3.2] };
    const c = simulate(t, 100, 100 + 0.3 + 1.2 * 2);
    expect(c.map((x) => x.songTime)).toEqual([3.1, 2.1, 2.6, 3.1, 2.1, 2.6, 3.1].map((v) => expect.closeTo(v, 9) as unknown as number));
    // First cycle: 3.1 plays 0.2 s after start; after the wrap at 0.3 s, 2.1 plays at 0.3 + 0.1.
    const rel = c.map((x) => x.when - 100);
    [0.2, 0.4, 0.9, 1.4, 1.6, 2.1, 2.6].forEach((v, i) => expect(rel[i]).toBeCloseTo(v, 9));
    expect(new Set(c.map((x) => x.when.toFixed(9))).size).toBe(c.length);
  });

  it("loops the whole song when no region is set", () => {
    const t: PlaybackTiming = { startCtxTime: 0, startOffset: 4.5, duration: 5, loop: [0, 5] };
    const c = simulate(t, 0, 1);
    expect(c.map((x) => x.songTime)).toEqual([4.6, 0.1].map((v) => expect.closeTo(v, 9) as unknown as number));
    expect(c[1].when).toBeCloseTo(0.6, 9);
  });

  it("returns nothing for an empty window or an invalid grid", () => {
    const t: PlaybackTiming = { startCtxTime: 0, startOffset: 0, duration: 10, loop: null };
    expect(clicksInWindow(grid, t, 1, 1)).toEqual([]);
    expect(clicksInWindow({ ...grid, bpm: 0 }, t, 0, 5)).toEqual([]);
  });
});

describe("output soft limiter", () => {
  it("is exactly transparent up to the threshold and never exceeds 1.0", async () => {
    const { softLimit, softLimitCurve, LIMITER_RANGE, LIMITER_THRESHOLD } = await import("@/lib/audio/playback-engine");
    for (const x of [0, 0.1, -0.5, 0.9, -0.9]) expect(softLimit(x)).toBe(x);
    for (const x of [0.95, 1.2, 1.5, 2, 5, -1.4]) {
      expect(Math.abs(softLimit(x))).toBeLessThanOrEqual(1);
      expect(Math.abs(softLimit(x))).toBeGreaterThan(LIMITER_THRESHOLD);
      expect(Math.sign(softLimit(x))).toBe(Math.sign(x));
    }
    // Monotonic, and the curve's identity region is reproduced by linear interpolation.
    const c = softLimitCurve(8193);
    for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1]);
    const at = (x: number) => {
      const pos = ((x / LIMITER_RANGE + 1) / 2) * (c.length - 1);
      const i = Math.floor(pos);
      return c[i] + (c[Math.min(c.length - 1, i + 1)] - c[i]) * (pos - i);
    };
    for (const x of [0.123, -0.456, 0.789]) expect(at(x)).toBeCloseTo(x, 6);
  });
});
