/**
 * STFT / iSTFT that reproduce `demucs.htdemucs.HTDemucs._spec` and `_ispec` exactly
 * (torch.stft / torch.istft with n_fft=4096, hop=1024, periodic Hann window,
 * normalized=True, center=True, reflect padding, Nyquist bin dropped).
 * Validated against the Python reference in scripts/model/validate.py.
 */
import { FFT } from "./fft";

export const N_FFT = 4096;
export const HOP = 1024;
export const N_FREQS = N_FFT / 2; // Nyquist bin dropped

let fftInstance: FFT | null = null;
let hannWindow: Float64Array | null = null;
function fft(): FFT {
  return (fftInstance ??= new FFT(N_FFT));
}
export function hann(): Float64Array {
  if (!hannWindow) {
    hannWindow = new Float64Array(N_FFT);
    for (let i = 0; i < N_FFT; i++) hannWindow[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);
  }
  return hannWindow;
}

/** torch 'reflect' padding index map (edge sample not repeated). */
export function reflectIndex(i: number, n: number): number {
  if (n === 1) return 0;
  const period = 2 * (n - 1);
  let k = i % period;
  if (k < 0) k += period;
  return k < n ? k : period - k;
}

export function framesFor(length: number): number {
  return Math.ceil(length / HOP);
}

/**
 * Spectrogram of one channel. Returns re/im arrays laid out [freq][frame]
 * (row-major, freq * frames + frame), matching a torch tensor [F, T].
 */
export function spec(x: Float32Array): { re: Float32Array; im: Float32Array; frames: number } {
  const L = x.length;
  const le = framesFor(L);
  const pad = (HOP / 2) * 3;
  const L1 = le * HOP + 2 * pad; // after HTDemucs re-padding
  const re = new Float32Array(N_FREQS * le);
  const im = new Float32Array(N_FREQS * le);
  const w = hann();
  const fr = new Float64Array(N_FFT);
  const fi = new Float64Array(N_FFT);
  const scale = 1 / Math.sqrt(N_FFT);
  const f = fft();
  for (let t = 0; t < le; t++) {
    // torch.stft centre-pads by N_FFT/2; HTDemucs keeps frames [2, 2 + le).
    const start = (t + 2) * HOP - N_FFT / 2;
    for (let k = 0; k < N_FFT; k++) {
      const p1 = reflectIndex(start + k, L1); // index into the re-padded signal
      const p0 = reflectIndex(p1 - pad, L); // index into the original signal
      fr[k] = x[p0] * w[k];
      fi[k] = 0;
    }
    f.transform(fr, fi, false);
    for (let b = 0; b < N_FREQS; b++) {
      re[b * le + t] = fr[b] * scale;
      im[b * le + t] = fi[b] * scale;
    }
  }
  return { re, im, frames: le };
}

/**
 * Inverse of `spec`: complex [N_FREQS x frames] (row-major) -> `length` samples.
 * `out` (optional) receives the samples, added if `accumulate` is true.
 */
export function ispec(
  re: ArrayLike<number>,
  im: ArrayLike<number>,
  frames: number,
  length: number,
  out?: Float32Array,
  accumulate = false,
): Float32Array {
  const result = out ?? new Float32Array(length);
  const pad = (HOP / 2) * 3;
  const T2 = frames + 4; // two zero frames padded on each side
  const total = N_FFT + HOP * (T2 - 1);
  const ola = new Float64Array(total);
  const wsum = new Float64Array(total);
  const w = hann();
  const fr = new Float64Array(N_FFT);
  const fi = new Float64Array(N_FFT);
  const f = fft();
  const scale = Math.sqrt(N_FFT) / N_FFT; // istft(normalized=True) and 1/N of the inverse DFT
  for (let j = 0; j < T2; j++) {
    const base = j * HOP;
    for (let k = 0; k < N_FFT; k++) wsum[base + k] += w[k] * w[k];
    const t = j - 2;
    if (t < 0 || t >= frames) continue; // zero frame
    fr[0] = re[t];
    fi[0] = 0; // imaginary part of DC ignored by irfft
    for (let b = 1; b < N_FREQS; b++) {
      const r = re[b * frames + t];
      const i = im[b * frames + t];
      fr[b] = r; fi[b] = i;
      fr[N_FFT - b] = r; fi[N_FFT - b] = -i;
    }
    fr[N_FREQS] = 0; fi[N_FREQS] = 0; // Nyquist re-inserted as zero
    f.transform(fr, fi, true);
    for (let k = 0; k < N_FFT; k++) ola[base + k] += fr[k] * scale * w[k];
  }
  const offset = N_FFT / 2 + pad;
  for (let n = 0; n < length; n++) {
    const p = offset + n;
    const ws = wsum[p];
    const v = ws > 1e-11 ? ola[p] / ws : ola[p];
    if (accumulate) result[n] += v;
    else result[n] = v;
  }
  return result;
}
