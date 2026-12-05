import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { spec, ispec, N_FREQS } from "@/lib/dsp/stft";
import { FFT } from "@/lib/dsp/fft";

const fx = (n: string) => {
  const b = fs.readFileSync(path.join(__dirname, "../fixtures", n));
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
};
function snr(ref: ArrayLike<number>, est: ArrayLike<number>) {
  let s = 0, e = 0;
  for (let i = 0; i < ref.length; i++) { s += ref[i] ** 2; e += (ref[i] - est[i]) ** 2; }
  return 10 * Math.log10(s / e);
}

describe("FFT", () => {
  it("matches a direct DFT", () => {
    const n = 16, f = new FFT(n);
    const re = new Float64Array(n).map((_, i) => Math.sin(i * 1.3) + i * 0.1), im = new Float64Array(n);
    const dr = new Float64Array(n), di = new Float64Array(n);
    for (let k = 0; k < n; k++) for (let t = 0; t < n; t++) {
      dr[k] += re[t] * Math.cos((-2 * Math.PI * k * t) / n);
      di[k] += re[t] * Math.sin((-2 * Math.PI * k * t) / n);
    }
    f.transform(re, im);
    for (let k = 0; k < n; k++) { expect(re[k]).toBeCloseTo(dr[k], 9); expect(im[k]).toBeCloseTo(di[k], 9); }
  });
  it("rejects non power-of-two sizes", () => expect(() => new FFT(12)).toThrow());
});

describe("Demucs-compatible STFT", () => {
  const x = fx("stft_x.f32");
  const z = fx("stft_z.f32");
  it("spec() matches torch HTDemucs._spec", () => {
    const { re, im, frames } = spec(x);
    expect(frames).toBe(20);
    expect(re.length).toBe(N_FREQS * frames);
    expect(snr(z.subarray(0, re.length), re)).toBeGreaterThan(100);
    expect(snr(z.subarray(re.length), im)).toBeGreaterThan(100);
  });
  it("ispec() matches torch HTDemucs._ispec", () => {
    const n = N_FREQS * 20;
    const re = new Float32Array(n), im = new Float32Array(n);
    for (let i = 0; i < n; i++) { re[i] = z[i] * 0.5; im[i] = z[n + i] * 0.5 + 0.1; }
    const y = ispec(re, im, 20, x.length);
    expect(snr(fx("istft_y.f32"), y)).toBeGreaterThan(100);
  });
  it("ispec(spec(x)) reconstructs band-limited signals", () => {
    // Demucs drops the Nyquist bin, so white noise cannot round-trip exactly;
    // anything below Nyquist (all real music) must.
    const tone = new Float32Array(30000).map((_, i) => Math.sin(i * 0.05) + 0.3 * Math.sin(i * 0.9 + 1));
    const { re, im, frames } = spec(tone);
    // HTDemucs also discards the two outermost frames on each side, so only the interior
    // (away from the first/last ~4096 samples) reconstructs exactly.
    const y = ispec(re, im, frames, tone.length);
    expect(snr(tone.subarray(4096, -4096), y.subarray(4096, -4096))).toBeGreaterThan(80);
  });
});
