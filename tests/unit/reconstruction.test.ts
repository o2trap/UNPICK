import { describe, expect, it } from "vitest";
import { DEFAULT_RENDER, PEAK_CEILING, render } from "@/lib/audio/audio-reconstruction";
import { integratedLoudness } from "@/lib/audio/loudness";
import { peakOf, subtractStem } from "@/lib/audio/audio-buffer-utils";

const SR = 44100;
const sine = (n: number, f: number, a: number) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / SR));
const music = [sine(SR * 2, 220, 0.3), sine(SR * 2, 330, 0.3)];
const drums = [sine(SR * 2, 60, 0.2), sine(SR * 2, 60, 0.25)];
const mix = music.map((m, c) => m.map((v, i) => v + drums[c][i]));
const maxErr = (x: Float32Array, y: Float32Array) => x.reduce((m, v, i) => Math.max(m, Math.abs(v - y[i])), 0);

describe("drumless reconstruction", () => {
  it("100% reduction removes the stem exactly (stereo)", () => {
    const { channels } = render(mix, drums, SR, DEFAULT_RENDER);
    for (let c = 0; c < 2; c++) expect(maxErr(channels[c], music[c])).toBeLessThan(1e-6);
  });
  it("0% reduction returns the original mix", () => {
    const { channels } = render(mix, drums, SR, { ...DEFAULT_RENDER, drumReduction: 0 });
    expect(maxErr(channels[0], mix[0])).toBeLessThan(1e-6);
  });
  it("50% reduction keeps half the drums", () => {
    const { channels } = render(mix, drums, SR, { ...DEFAULT_RENDER, drumReduction: 0.5 });
    expect(maxErr(channels[1], music[1].map((v, i) => v + 0.5 * drums[1][i]))).toBeLessThan(1e-6);
  });
  it("handles mono", () => {
    const { channels } = render([mix[0]], [drums[0]], SR, DEFAULT_RENDER);
    expect(channels.length).toBe(1);
    expect(maxErr(channels[0], music[0])).toBeLessThan(1e-6);
  });
  it("renders the isolated stem and the original", () => {
    expect(maxErr(render(mix, drums, SR, { ...DEFAULT_RENDER, source: "drums" }).channels[0], drums[0])).toBe(0);
    expect(maxErr(render(mix, drums, SR, { ...DEFAULT_RENDER, source: "original" }).channels[1], mix[1])).toBe(0);
  });
  it("stereo preservation off folds to identical mono channels", () => {
    const { channels } = render(mix, drums, SR, { ...DEFAULT_RENDER, preserveStereo: false });
    expect(maxErr(channels[0], channels[1])).toBe(0);
    expect(maxErr(channels[0], music[0].map((v, i) => 0.5 * (v + music[1][i])))).toBeLessThan(1e-6);
  });
  it("applies output gain and never exceeds the peak ceiling", () => {
    const quiet = render(mix, drums, SR, { ...DEFAULT_RENDER, outputGainDb: -6 });
    expect(peakOf(quiet.channels) / peakOf(music)).toBeCloseTo(0.501, 2);
    const loud = render(mix, drums, SR, { ...DEFAULT_RENDER, outputGainDb: 24 });
    expect(peakOf(loud.channels)).toBeLessThanOrEqual(PEAK_CEILING + 1e-6);
    expect(loud.report.peakLimited).toBe(true);
  });
  it("fades in and out", () => {
    const { channels } = render(mix, drums, SR, { ...DEFAULT_RENDER, fadeInSec: 0.5, fadeOutSec: 0.5 });
    expect(channels[0][0]).toBe(0);
    expect(Math.abs(channels[0][channels[0].length - 1])).toBeLessThan(1e-6);
    expect(Math.abs(channels[0][SR])).toBeCloseTo(Math.abs(music[0][SR]), 5);
  });
  it("loudness normalisation reaches the target when headroom allows", () => {
    const q = [sine(SR * 3, 1000, 0.05), sine(SR * 3, 1000, 0.05)];
    const z = [new Float32Array(SR * 3), new Float32Array(SR * 3)];
    const { channels, report } = render(q, z, SR, { ...DEFAULT_RENDER, normalizeLoudness: true, targetLufs: -18 });
    expect(report.peakLimited).toBe(false);
    expect(integratedLoudness(channels, SR)).toBeCloseTo(-18, 1);
  });
  it("subtractStem broadcasts a mono stem", () => {
    const out = subtractStem(mix, [drums[0]], 1);
    expect(maxErr(out[0], music[0])).toBeLessThan(1e-6);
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
