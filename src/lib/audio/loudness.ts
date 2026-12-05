/**
 * Integrated loudness (LUFS) per ITU-R BS.1770-4: K-weighting, 400 ms blocks with 75% overlap,
 * absolute (-70 LUFS) and relative (-10 LU) gating. Filter coefficients are derived for any
 * sample rate (as in libebur128).
 */
function kWeightingCoeffs(fs: number) {
  // Stage 1: high-shelf
  let f0 = 1681.974450955533, Q = 0.7071752369554196;
  const G = 3.999843853973347;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const pb = [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0];
  const pa = [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  // Stage 2: high-pass (RLB)
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  const rb = [1, -2, 1];
  const ra = [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  return { pb, pa, rb, ra };
}

function biquad(x: Float32Array, b: number[], a: number[]): Float64Array {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = b[0] * x0 + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    y[i] = y0;
  }
  return y;
}

export function integratedLoudness(channels: Float32Array[], sampleRate: number): number {
  const { pb, pa, rb, ra } = kWeightingCoeffs(sampleRate);
  const weighted = channels.slice(0, 2).map((ch) => {
    const s1 = biquad(ch, pb, pa);
    const f = new Float32Array(s1.length);
    for (let i = 0; i < f.length; i++) f[i] = s1[i];
    return biquad(f, rb, ra);
  });
  const n = weighted[0].length;
  const block = Math.round(0.4 * sampleRate);
  const step = Math.round(0.1 * sampleRate);
  const powers: number[] = [];
  if (n < block) return -Infinity;
  for (let s = 0; s + block <= n; s += step) {
    let sum = 0;
    for (const w of weighted) for (let i = s; i < s + block; i++) sum += w[i] * w[i];
    powers.push(sum / block);
  }
  const lufs = (p: number) => -0.691 + 10 * Math.log10(p);
  const abs = powers.filter((p) => lufs(p) > -70);
  if (!abs.length) return -Infinity;
  const relThresh = lufs(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const rel = abs.filter((p) => lufs(p) > relThresh);
  if (!rel.length) return -Infinity;
  return lufs(rel.reduce((a, b) => a + b, 0) / rel.length);
}
