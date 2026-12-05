/**
 * High-quality band-limited resampler (Kaiser-windowed sinc, polyphase table with linear
 * interpolation between phases). Used to bring audio to the model rate (44.1 kHz) and the
 * drum stem back to the file's original rate — the original audio itself is never resampled.
 */

const ZERO_CROSSINGS = 32; // per side, at the filter cutoff
const PHASES = 1024;
const BETA = 9.0; // Kaiser beta: ~-90 dB stop-band

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 64; k++) {
    term *= (x / (2 * k)) * (x / (2 * k));
    sum += term;
    if (term < 1e-14 * sum) break;
  }
  return sum;
}

interface Kernel {
  half: number; // taps per side
  table: Float32Array; // (PHASES + 1) rows of 2*half taps
}

const kernelCache = new Map<string, Kernel>();

function kernelFor(ratio: number): Kernel {
  // Cutoff relative to the input Nyquist; lowered when downsampling to prevent aliasing.
  const cutoff = Math.min(1, ratio) * 0.98;
  const half = Math.ceil(ZERO_CROSSINGS / cutoff);
  const key = `${cutoff}`;
  const cached = kernelCache.get(key);
  if (cached) return cached;
  const taps = 2 * half;
  const table = new Float32Array((PHASES + 1) * taps);
  const i0b = besselI0(BETA);
  for (let p = 0; p <= PHASES; p++) {
    const frac = p / PHASES;
    for (let j = 0; j < taps; j++) {
      const d = j - half + 1 - frac; // input index offset minus fractional position
      const x = d * cutoff;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const t = d / half;
      const win = Math.abs(t) >= 1 ? 0 : besselI0(BETA * Math.sqrt(1 - t * t)) / i0b;
      table[p * taps + j] = cutoff * sinc * win;
    }
  }
  const k = { half, table };
  kernelCache.set(key, k);
  return k;
}

/** Resample one channel. Output length = round(input.length * toRate / fromRate). */
export function resampleChannel(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input.slice();
  const ratio = toRate / fromRate;
  const outLen = Math.round(input.length * ratio);
  const out = new Float32Array(outLen);
  const { half, table } = kernelFor(ratio);
  const taps = 2 * half;
  const n = input.length;
  const step = fromRate / toRate;
  for (let o = 0; o < outLen; o++) {
    const pos = o * step;
    const base = Math.floor(pos);
    const pf = (pos - base) * PHASES;
    const p0 = Math.floor(pf);
    const a = pf - p0;
    const r0 = p0 * taps;
    const r1 = r0 + taps;
    const first = base - half + 1;
    const jStart = Math.max(0, -first);
    const jEnd = Math.min(taps, n - first);
    let acc = 0;
    for (let j = jStart; j < jEnd; j++) {
      const h0 = table[r0 + j];
      acc += input[first + j] * (h0 + a * (table[r1 + j] - h0));
    }
    out[o] = acc;
  }
  return out;
}

export function resample(channels: Float32Array[], fromRate: number, toRate: number): Float32Array[] {
  return channels.map((c) => resampleChannel(c, fromRate, toRate));
}
