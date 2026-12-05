import { describe, expect, it } from "vitest";
import { DEFAULT_RENDER, PEAK_CEILING, render, type RenderTrack } from "@/lib/audio/audio-reconstruction";
import { integratedLoudness } from "@/lib/audio/loudness";
import { peakOf, subtractStem, sumStems } from "@/lib/audio/audio-buffer-utils";
import { makeClick, mixClicks } from "@/lib/audio/metronome";
import type { StemSet } from "@/types/separation";
import type { BeatGrid } from "@/types/tempo";

const SR = 44100;
const sine = (n: number, f: number, a: number) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / SR));
const music = [sine(SR * 2, 220, 0.3), sine(SR * 2, 330, 0.3)];
const drums = [sine(SR * 2, 60, 0.2), sine(SR * 2, 60, 0.25)];
const mix = music.map((m, c) => m.map((v, i) => v + drums[c][i]));
const maxErr = (x: Float32Array, y: Float32Array) => x.reduce((m, v, i) => Math.max(m, Math.abs(v - y[i])), 0);

const R = (orig: Float32Array[], d: Float32Array[], settings = DEFAULT_RENDER, track: RenderTrack = "result") =>
  render(orig, { drums: d }, ["drums"], SR, settings, track);

describe("drumless reconstruction", () => {
  it("100% reduction removes the stem exactly (stereo)", () => {
    const { channels } = R(mix, drums);
    for (let c = 0; c < 2; c++) expect(maxErr(channels[c], music[c])).toBeLessThan(1e-6);
  });
  it("0% reduction returns the original mix", () => {
    const { channels } = R(mix, drums, { ...DEFAULT_RENDER, removalAmount: 0 });
    expect(maxErr(channels[0], mix[0])).toBeLessThan(1e-6);
  });
  it("50% reduction keeps half the drums", () => {
    const { channels } = R(mix, drums, { ...DEFAULT_RENDER, removalAmount: 0.5 });
    expect(maxErr(channels[1], music[1].map((v, i) => v + 0.5 * drums[1][i]))).toBeLessThan(1e-6);
  });
  it("handles mono", () => {
    const { channels } = R([mix[0]], [drums[0]]);
    expect(channels.length).toBe(1);
    expect(maxErr(channels[0], music[0])).toBeLessThan(1e-6);
  });
  it("renders the isolated stem and the original", () => {
    expect(maxErr(R(mix, drums, DEFAULT_RENDER, "removed").channels[0], drums[0])).toBe(0);
    expect(maxErr(R(mix, drums, DEFAULT_RENDER, "original").channels[1], mix[1])).toBe(0);
  });
  it("stereo preservation off folds to identical mono channels", () => {
    const { channels } = R(mix, drums, { ...DEFAULT_RENDER, preserveStereo: false });
    expect(maxErr(channels[0], channels[1])).toBe(0);
    expect(maxErr(channels[0], music[0].map((v, i) => 0.5 * (v + music[1][i])))).toBeLessThan(1e-6);
  });
  it("applies output gain and never exceeds the peak ceiling", () => {
    const quiet = R(mix, drums, { ...DEFAULT_RENDER, outputGainDb: -6 });
    expect(peakOf(quiet.channels) / peakOf(music)).toBeCloseTo(0.501, 2);
    const loud = R(mix, drums, { ...DEFAULT_RENDER, outputGainDb: 24 });
    expect(peakOf(loud.channels)).toBeLessThanOrEqual(PEAK_CEILING + 1e-6);
    expect(loud.report.peakLimited).toBe(true);
  });
  it("fades in and out", () => {
    const { channels } = R(mix, drums, { ...DEFAULT_RENDER, fadeInSec: 0.5, fadeOutSec: 0.5 });
    expect(channels[0][0]).toBe(0);
    expect(Math.abs(channels[0][channels[0].length - 1])).toBeLessThan(1e-6);
    expect(Math.abs(channels[0][SR])).toBeCloseTo(Math.abs(music[0][SR]), 5);
  });
  it("loudness normalisation reaches the target when headroom allows", () => {
    const q = [sine(SR * 3, 1000, 0.05), sine(SR * 3, 1000, 0.05)];
    const z = [new Float32Array(SR * 3), new Float32Array(SR * 3)];
    const { channels, report } = R(q, z, { ...DEFAULT_RENDER, normalizeLoudness: true, targetLufs: -18 });
    expect(report.peakLimited).toBe(false);
    expect(integratedLoudness(channels, SR)).toBeCloseTo(-18, 1);
  });
  it("subtractStem broadcasts a mono stem", () => {
    const out = subtractStem(mix, [drums[0]], 1);
    expect(maxErr(out[0], music[0])).toBeLessThan(1e-6);
  });
});

describe("multi-instrument reconstruction", () => {
  const N = SR * 2;
  const bass = [sine(N, 55, 0.15), sine(N, 55, 0.1)];
  const vocals = [sine(N, 440, 0.1), sine(N, 440, 0.12)];
  const rest = [sine(N, 660, 0.1), sine(N, 770, 0.1)];
  const stems: StemSet = { drums, bass, vocals };
  const full = rest.map((r, c) => r.map((v, i) => v + drums[c][i] + bass[c][i] + vocals[c][i]));

  it("subtracts the sum of every removed stem", () => {
    const { channels } = render(full, stems, ["drums", "bass", "vocals"], SR, DEFAULT_RENDER, "result");
    for (let c = 0; c < 2; c++) expect(maxErr(channels[c], rest[c])).toBeLessThan(1e-6);
  });
  it("leaves stems that are not removed in the mix", () => {
    const { channels } = render(full, stems, ["vocals"], SR, DEFAULT_RENDER, "result");
    const want = full[0].map((v, i) => v - vocals[0][i]);
    expect(maxErr(channels[0], want)).toBeLessThan(1e-6);
  });
  it("partial reduction scales the summed stems", () => {
    const { channels } = render(full, stems, ["drums", "bass"], SR, { ...DEFAULT_RENDER, removalAmount: 0.25 }, "result");
    const want = full[1].map((v, i) => v - 0.25 * (drums[1][i] + bass[1][i]));
    expect(maxErr(channels[1], want)).toBeLessThan(1e-6);
  });
  it("removed track is the unity sum of the removed stems only", () => {
    const { channels } = render(full, stems, ["bass", "drums"], SR, DEFAULT_RENDER, "removed");
    for (let c = 0; c < 2; c++) expect(maxErr(channels[c], drums[c].map((v, i) => v + bass[c][i]))).toBeLessThan(1e-6);
  });
  it("ignores duplicate instruments", () => {
    const { channels } = render(full, stems, ["bass", "bass"], SR, DEFAULT_RENDER, "removed");
    expect(maxErr(channels[0], bass[0])).toBeLessThan(1e-6);
  });
  it("rejects a removed instrument with no stem, and an empty removal for stem tracks", () => {
    expect(() => render(full, stems, ["other"], SR, DEFAULT_RENDER, "result")).toThrow(/other/);
    expect(() => render(full, stems, [], SR, DEFAULT_RENDER, "removed")).toThrow();
    expect(render(full, {}, [], SR, DEFAULT_RENDER, "original").channels[0]).toEqual(full[0]);
  });
  it("preserves length and channel count at any sample rate", () => {
    for (const sr of [22050, 44100, 48000]) {
      const n = Math.round(sr * 1.3) + 7;
      const o = [new Float32Array(n).fill(0.1), new Float32Array(n).fill(0.2)];
      const d = [new Float32Array(n).fill(0.05), new Float32Array(n).fill(0.05)];
      for (const track of ["result", "removed", "original"] as const) {
        const { channels } = render(o, { drums: d, bass: d }, ["drums", "bass"], sr, DEFAULT_RENDER, track);
        expect(channels.length).toBe(2);
        expect(channels.every((ch) => ch.length === n)).toBe(true);
      }
    }
  });
  it("sumStems sums the chosen stems and skips missing ones", () => {
    const s = sumStems(stems, ["drums", "vocals", "other"], 2)!;
    expect(maxErr(s[1], drums[1].map((v, i) => v + vocals[1][i]))).toBeLessThan(1e-6);
    expect(sumStems(stems, ["other"], 2)).toBeNull();
    expect(sumStems(stems, ["bass"], 2)).toBe(bass);
  });
});

describe("metronome in export", () => {
  const N = SR * 4;
  const silent = () => [new Float32Array(N), new Float32Array(N)];
  const grid: BeatGrid = { bpm: 120, firstBeat: 0.25, beatsPerBar: 4, confidence: 1 };

  it("places clicks at the beat sample positions, accented on downbeats", () => {
    const { channels } = render(silent(), {}, [], SR, DEFAULT_RENDER, "original", { grid, volume: 0.5 });
    const accent = makeClick(SR, true), normal = makeClick(SR, false);
    const beats = [0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75];
    for (const [k, t] of beats.entries()) {
      const pos = Math.round(t * SR);
      const click = k % 4 === 0 ? accent : normal;
      expect(channels[0][pos - 1]).toBe(0);
      for (const j of [1, 10, 100, 500]) {
        expect(channels[0][pos + j]).toBeCloseTo(0.5 * click[j], 6);
        expect(channels[1][pos + j]).toBeCloseTo(0.5 * click[j], 6);
      }
    }
    // Nothing between beats.
    expect(peakOf([channels[0].subarray(Math.round(0.25 * SR) + accent.length, Math.round(0.75 * SR))])).toBe(0);
    expect(peakOf(channels)).toBeCloseTo(0.45, 3);
  });
  it("is mixed after loudness/output gain so the click level is independent of them", () => {
    const quiet = [sine(N, 220, 0.01), sine(N, 220, 0.01)];
    const out = render(quiet, {}, [], SR, { ...DEFAULT_RENDER, outputGainDb: -20 }, "original", { grid, volume: 0.5 });
    const pos = Math.round(0.25 * SR) + 40;
    const music = quiet[0][pos] * 0.1;
    expect(out.channels[0][pos] - music).toBeCloseTo(0.5 * makeClick(SR, true)[40], 4);
  });
  it("adds clicks to the result track without changing the music", () => {
    const noClicks = render(mix.map((c) => c.slice()), { drums }, ["drums"], SR, DEFAULT_RENDER, "result");
    const withClicks = render(mix, { drums }, ["drums"], SR, DEFAULT_RENDER, "result", { grid: { ...grid, firstBeat: 0.5 }, volume: 0.3 });
    const diff = withClicks.channels[0].map((v, i) => v - noClicks.channels[0][i]);
    const clickOnly = [new Float32Array(mix[0].length)];
    mixClicks(clickOnly, SR, { ...grid, firstBeat: 0.5 }, 0.3);
    expect(maxErr(diff, clickOnly[0])).toBeLessThan(1e-6);
  });
  it("fades the clicks and keeps the peak under the ceiling without turning the song down", () => {
    const loud = [sine(N, 220, 0.9), sine(N, 220, 0.9)];
    const g0 = { ...grid, firstBeat: 0 };
    const plain = render(loud.map((c) => c.slice()), {}, [], SR, { ...DEFAULT_RENDER, fadeInSec: 1 }, "original");
    const r = render(loud, {}, [], SR, { ...DEFAULT_RENDER, fadeInSec: 1 }, "original", { grid: g0, volume: 1 });
    expect(peakOf(r.channels)).toBeLessThanOrEqual(PEAK_CEILING + 1e-6);
    // The music itself never exceeded the ceiling, so the click doesn't lower its level.
    expect(r.report.peakLimited).toBe(false);
    expect(r.report.appliedGainDb).toBeCloseTo(0, 9);
    const between = Math.round(0.3 * SR); // between the beats at 0 and 0.5 s
    for (const i of [between, between + 100, Math.round(2.2 * SR)]) expect(r.channels[0][i]).toBeCloseTo(plain.channels[0][i], 7);
    expect(r.channels[0][0]).toBe(0);
    // Clicks on loud passages are still audible (turned down only as far as needed).
    const pos = Math.round(2 * SR);
    let maxDiff = 0;
    for (let i = pos; i < pos + 200; i++) maxDiff = Math.max(maxDiff, Math.abs(r.channels[0][i] - plain.channels[0][i]));
    expect(maxDiff).toBeGreaterThan(0.02);
  });
  it("a music peak above the ceiling is limited by the music alone, whatever the click", () => {
    const hot = [sine(N, 220, 1.2), sine(N, 220, 1.2)];
    const a = render(hot.map((c) => c.slice()), {}, [], SR, DEFAULT_RENDER, "original");
    const b = render(hot, {}, [], SR, DEFAULT_RENDER, "original", { grid, volume: 1 });
    expect(b.report.appliedGainDb).toBeCloseTo(a.report.appliedGainDb, 9);
    expect(peakOf(b.channels)).toBeLessThanOrEqual(PEAK_CEILING + 1e-6);
  });
  it("volume 0 or no metronome adds nothing", () => {
    const a = render(silent(), {}, [], SR, DEFAULT_RENDER, "original", { grid, volume: 0 });
    const b = render(silent(), {}, [], SR, DEFAULT_RENDER, "original", null);
    expect(peakOf(a.channels)).toBe(0);
    expect(peakOf(b.channels)).toBe(0);
  });
});

describe("loudness meter", () => {
  it("reads a 1 kHz full-scale stereo sine at about -0.7 LUFS... per BS.1770 (−3.01 dB per channel sine)", () => {
    // A 0 dBFS 1 kHz sine in both channels measures ≈ +0.0 LUFS... BS.1770: -3.01 + 3.01 (two channels) - 0.691 + K-weight gain at 1 kHz (~+0.69)
    const s = [sine(SR * 3, 1000, 1), sine(SR * 3, 1000, 1)];
    expect(integratedLoudness(s, SR)).toBeCloseTo(0, 0);
  });
  it("is -Infinity for silence", () => {
    expect(integratedLoudness([new Float32Array(SR)], SR)).toBe(-Infinity);
  });
});
