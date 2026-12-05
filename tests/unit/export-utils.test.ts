import { describe, expect, it } from "vitest";
import { downmixToStereo, computeMixPeaks, computePeaks } from "@/lib/audio/audio-buffer-utils";
import { estimateSize, mp3OutputRate } from "@/lib/audio/audio-encoder";
import { loadPreferences } from "@/lib/settings";

describe("surround downmix", () => {
  it("passes mono/stereo through untouched", () => {
    const s = [new Float32Array([1, 2]), new Float32Array([3, 4])];
    expect(downmixToStereo(s)).toBe(s);
  });
  it("folds 5.1 to stereo with BS.775 weights and headroom", () => {
    const one = () => new Float32Array([1]);
    const [L, R] = downmixToStereo([one(), new Float32Array([0]), one(), one(), one(), new Float32Array([0])]);
    const g = 1 / (1 + 2 * Math.SQRT1_2);
    expect(L[0]).toBeCloseTo((1 + Math.SQRT1_2 + Math.SQRT1_2) * g, 6); // L + .707C + .707Ls, LFE dropped
    expect(R[0]).toBeCloseTo(Math.SQRT1_2 * g, 6);
    expect(Math.abs(L[0])).toBeLessThanOrEqual(1);
  });
  it("maps 4-channel quad (L R Ls Rs) without a centre", () => {
    const v = (x: number) => new Float32Array([x]);
    const [L, R] = downmixToStereo([v(0), v(0), v(1), v(0.5)]);
    const g = 1 / (1 + Math.SQRT1_2);
    expect(L[0]).toBeCloseTo(Math.SQRT1_2 * g, 6);
    expect(R[0]).toBeCloseTo(0.5 * Math.SQRT1_2 * g, 6);
  });
  it("maps 5-channel (L R C Ls Rs) using every channel", () => {
    const v = (x: number) => new Float32Array([x]);
    const [L, R] = downmixToStereo([v(0), v(0), v(0), v(1), v(0.5)]);
    const g = 1 / (1 + 2 * Math.SQRT1_2);
    expect(L[0]).toBeCloseTo(Math.SQRT1_2 * g, 6);
    expect(R[0]).toBeCloseTo(0.5 * Math.SQRT1_2 * g, 6);
  });
});

describe("MP3 output rate", () => {
  it("keeps MPEG-1 rates and resamples the rest so 128–320 kbps is valid", () => {
    expect(mp3OutputRate(44100)).toBe(44100);
    expect(mp3OutputRate(48000)).toBe(48000);
    expect(mp3OutputRate(32000)).toBe(32000);
    expect(mp3OutputRate(22050)).toBe(44100);
    expect(mp3OutputRate(8000)).toBe(48000);
    expect(mp3OutputRate(96000)).toBe(48000);
    expect(mp3OutputRate(88200)).toBe(44100);
  });
  it("estimates sizes", () => {
    expect(estimateSize("mp3", 60, 44100, 2, 320)).toBe(2_400_000);
    expect(estimateSize("wav16", 1, 44100, 2, 320)).toBe(44 + 44100 * 4);
    expect(estimateSize("wav24", 1, 48000, 1, 320)).toBe(44 + 48000 * 3);
  });
});

describe("waveform peaks", () => {
  it("mix peaks equal peaks of the explicitly mixed signal", () => {
    const o = [Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 7)), Float32Array.from({ length: 1000 }, (_, i) => Math.cos(i / 5))];
    const d = [Float32Array.from({ length: 1000 }, (_, i) => 0.3 * Math.sin(i / 3)), Float32Array.from({ length: 1000 }, () => 0.1)];
    const mixed = o.map((c, k) => c.map((v, i) => v - 0.8 * d[k][i]));
    const a = computeMixPeaks(o, d, 1, -0.8, 50), b = computePeaks(mixed, 50);
    for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], 5);
  });
});

describe("preferences", () => {
  it("falls back to defaults without localStorage", () => {
    expect(loadPreferences().quality).toBe("balanced");
  });
});
