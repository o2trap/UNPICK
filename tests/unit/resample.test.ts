import { describe, expect, it } from "vitest";
import { resampleChannel } from "@/lib/dsp/resample";

function tone(n: number, f: number, sr: number) {
  return Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * f * i) / sr));
}
function snrVs(x: Float32Array, f: number, sr: number, skip: number) {
  let s = 0, e = 0;
  for (let i = skip; i < x.length - skip; i++) { const r = Math.sin((2 * Math.PI * f * i) / sr); s += r * r; e += (r - x[i]) ** 2; }
  return 10 * Math.log10(s / e);
}

describe("resampler", () => {
  it("is identity at equal rates", () => {
    const x = tone(1000, 440, 44100);
    expect(resampleChannel(x, 44100, 44100)).toEqual(x);
  });
  for (const [from, to] of [[48000, 44100], [44100, 48000], [96000, 44100], [22050, 44100], [44100, 96000]]) {
    it(`${from} -> ${to} Hz preserves a 1 kHz tone (>70 dB SNR) and length`, () => {
      const x = tone(from, 1000, from);
      const y = resampleChannel(x, from, to);
      expect(y.length).toBe(Math.round(x.length * (to / from)));
      expect(snrVs(y, 1000, to, 200)).toBeGreaterThan(70);
    });
  }
  it("attenuates content above the new Nyquist when downsampling", () => {
    const x = tone(96000, 30000, 96000); // above 22.05 kHz
    const y = resampleChannel(x, 96000, 44100);
    const rms = Math.sqrt(y.slice(500, -500).reduce((a, v) => a + v * v, 0) / (y.length - 1000));
    expect(20 * Math.log10(rms / Math.SQRT1_2)).toBeLessThan(-60);
  });
});
