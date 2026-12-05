import { describe, expect, it } from "vitest";
import { centredWindow, planSegments, shiftOffsets, triangularWeight } from "@/lib/audio/audio-chunking";
import { AbortError, countSegments, extractDrums, type InferSegment } from "@/lib/separation/drum-extractor";

const SEG = 4000;
function signal(n: number, seed = 1) {
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) { a[i] = Math.sin(i * 0.013 * seed) + 0.2 * Math.sin(i * 0.31); b[i] = Math.cos(i * 0.007) * 0.5; }
  return [a, b];
}
const maxErr = (x: Float32Array, y: Float32Array) => x.reduce((m, v, i) => Math.max(m, Math.abs(v - y[i])), 0);

describe("segment planning", () => {
  it("triangular weight is symmetric with peak 1", () => {
    const w = triangularWeight(10);
    expect(Math.max(...w)).toBe(1);
    expect(w[0]).toBeCloseTo(w[9]);
  });
  it("covers the whole signal with the demucs stride", () => {
    const p = planSegments(10000, SEG, 0.25);
    expect(p.stride).toBe(3000);
    expect(p.offsets).toEqual([0, 3000, 6000, 9000]);
  });
  it("centres short chunks with real context and zero padding", () => {
    const x = [Float32Array.from({ length: 10 }, (_, i) => i + 1)];
    const { window, start } = centredWindow(x, 8, 2, 6);
    expect(start).toBe(2);
    expect(Array.from(window[0])).toEqual([7, 8, 9, 10, 0, 0]);
  });
  it("shift offsets stay within [0, maxShift]", () => {
    expect(shiftOffsets(1, 100)).toEqual([100]);
    for (const o of shiftOffsets(4, 100)) { expect(o).toBeGreaterThanOrEqual(0); expect(o).toBeLessThanOrEqual(100); }
  });
});

describe("extractDrums overlap-add reconstruction", () => {
  // A position-independent stand-in network (scales its input) lets us verify that
  // segmenting, centred padding, weighting, normalisation and shifts reassemble exactly.
  const scaleModel = (k: number): InferSegment => async (w) => w.map((c) => c.map((v) => v * k));
  for (const [name, overlap, shifts] of [["fast", 0.1, 1], ["balanced", 0.25, 1], ["high", 0.25, 2]] as const) {
    it(`is sample-exact for ${name} preset settings`, async () => {
      const x = signal(SEG * 3 + 777);
      const out = await extractDrums(x, scaleModel(0.5), { segmentLength: SEG, overlap, shifts, maxShift: 500 });
      // The network sees mean/std-normalised audio, so the expected stem is 0.5·(x − μ) + μ.
      let mu = 0;
      for (let i = 0; i < x[0].length; i++) mu += (x[0][i] + x[1][i]) / 2;
      mu /= x[0].length;
      for (let c = 0; c < 2; c++) {
        expect(out[c].length).toBe(x[c].length);
        expect(maxErr(out[c], x[c].map((v) => 0.5 * (v - mu) + mu))).toBeLessThan(1e-5);
      }
    });
  }
  it("handles signals shorter than one segment", async () => {
    const x = signal(1234);
    const out = await extractDrums(x, scaleModel(1), { segmentLength: SEG, overlap: 0.25, shifts: 1, maxShift: 500 });
    expect(maxErr(out[0], x[0])).toBeLessThan(1e-4);
  });
  it("reports real per-segment progress", async () => {
    const x = signal(SEG * 2);
    const seen: number[] = [];
    const opts = { segmentLength: SEG, overlap: 0.25, shifts: 2, maxShift: 500 };
    await extractDrums(x, scaleModel(1), { ...opts, onSegment: (d) => seen.push(d) });
    expect(seen.length).toBe(countSegments(x[0].length, opts));
    expect(seen.at(-1)).toBe(seen.length);
  });
  it("stops when aborted", async () => {
    const ctrl = new AbortController();
    const x = signal(SEG * 4);
    let calls = 0;
    const p = extractDrums(x, async (w) => { if (++calls === 2) ctrl.abort(); return w; }, { segmentLength: SEG, overlap: 0.25, shifts: 1, maxShift: 0, signal: ctrl.signal });
    await expect(p).rejects.toBeInstanceOf(AbortError);
    expect(calls).toBe(2);
  });
  it("rejects non-stereo input", async () => {
    await expect(extractDrums([new Float32Array(10)], scaleModel(1), { segmentLength: SEG, overlap: 0.25, shifts: 1, maxShift: 0 })).rejects.toThrow();
  });
});
