/**
 * Tempo, beat-phase and downbeat detection from decoded PCM. Pure TypeScript, no DOM:
 * runs in a worker (see workers/analysis.worker.ts) or in tests.
 *
 * Pipeline:
 *  1. Mono mix + decimation to ~5.5 kHz (beat information lives well below 2.7 kHz).
 *  2. STFT magnitude (256-point Hann = 46 ms, 64-sample = ~11.6 ms hop; two real frames per
 *     complex FFT).
 *  3. Log-compressed spectral flux, half-wave rectified, local mean subtracted. Bands: full band
 *     (beat tracking), < 1.5 kHz, < 150 Hz (kick → downbeat), plus a linear-magnitude flux over
 *     40 Hz – 1 kHz (kick/snare/bass; hi-hats barely count) for octave and phase decisions.
 *     Audio without real transients (silence, sustained tones, drones, noise) gets no tempo.
 *  4. Autocorrelation comb tempogram over 60–200 BPM with a mild log-normal prior at 120 BPM.
 *  5. Octave checks: off-beats nearly as strong as the beats → double the tempo; kick/snare only
 *     on alternate beats (slow songs with 8th-note hats) → halve it. Near-ties lower the confidence.
 *  6. Fine BPM search (coarse 0.05 then 0.01 BPM) maximising the phase-folded onset peak over
 *     the whole song; the beat phase is the folded peak (parabolically interpolated), moved by
 *     half a beat when the kick/snare energy sits on the other half (loud off-beat hats/skanks).
 *  7. Downbeat: of the beatsPerBar candidate phases, the one with the most kick energy plus the
 *     most harmonic (bass/chord) change.
 */
import { FFT } from "@/lib/dsp/fft";
import type { BeatGrid } from "@/types/tempo";

const TARGET_RATE = 5512.5;
const N_FFT = 256;
const HOP = 64;
const MIN_BPM = 60;
const MAX_BPM = 200;
const PRIOR_CENTER = 120;
const PRIOR_SIGMA_OCT = 1;
const BEATS_PER_BAR = 4;
const LOG_GAIN = 1000;
const FOLD_BINS = 96;
/**
 * Correction from onset-envelope peak to the true attack (seconds), measured on synthetic
 * clicks/kicks (~+10 ms) and the fixture song (~+4 ms): the log-flux of an attack peaks while it
 * enters the leading edge of the 46 ms window, i.e. in a frame centred before the attack.
 */
const ENVELOPE_LATENCY_SEC = 0.008;

/**
 * Starting point for a grid the user sets by hand (e.g. when no tempo could be detected).
 * Never presented as a detection result: detectTempo returns null instead.
 */
export const MANUAL_BEAT_GRID: BeatGrid = { bpm: 120, firstBeat: 0, beatsPerBar: BEATS_PER_BAR, confidence: 0 };

interface Envelopes {
  full: Float32Array;
  mid: Float32Array;
  low: Float32Array;
  /** Low/mid spectrum (40 Hz – 1 kHz, linear magnitude) per frame, frame-major, tonalDims wide. */
  tonal: Float32Array;
  tonalDims: number;
  frameRate: number;
  /** Linear-magnitude flux, 40 Hz – 1 kHz (kick/snare/bass weighted; hi-hats barely count). */
  lin: Float32Array;
  /** Linear-magnitude flux, 40–150 Hz (kick). */
  linLow: Float32Array;
}

/**
 * Mono mix + decimation by `factor`: non-overlapping box sums, then a [1/4, 1/2, 1/4] smoother
 * at the decimated rate (cheap anti-aliasing; exact filtering doesn't matter for onset detection).
 */
function downmix(channels: Float32Array[], factor: number): Float32Array {
  const len = channels.reduce((m, c) => Math.min(m, c.length), Infinity);
  const outLen = Math.floor(len / factor);
  const box = new Float32Array(outLen);
  const scale = 1 / (factor * channels.length);
  for (const ch of channels) {
    if (factor === 1) {
      for (let i = 0; i < outLen; i++) box[i] += ch[i] * scale;
      continue;
    }
    for (let i = 0, j = 0; i < outLen; i++, j += factor) {
      let s = 0;
      const end = j + factor;
      for (let k = j; k < end; k++) s += ch[k];
      box[i] += s * scale;
    }
  }
  if (outLen < 3) return box;
  const out = new Float32Array(outLen);
  out[0] = 0.75 * box[0] + 0.25 * box[1];
  for (let i = 1; i < outLen - 1; i++) out[i] = 0.25 * (box[i - 1] + box[i + 1]) + 0.5 * box[i];
  out[outLen - 1] = 0.75 * box[outLen - 1] + 0.25 * box[outLen - 2];
  return out;
}

function onsetEnvelopes(x: Float32Array, rate: number): Envelopes {
  const nFrames = Math.floor(x.length / HOP) + 1;
  const nBins = N_FFT / 2 + 1;
  const lowBins = Math.max(2, Math.min(nBins, Math.ceil((150 * N_FFT) / rate)));
  const midBins = Math.min(nBins, Math.ceil((1500 * N_FFT) / rate));
  // Bass/chord content: chord and bass-note changes mostly happen on downbeats.
  const tonalLo = Math.max(1, Math.round((40 * N_FFT) / rate));
  const tonalHi = Math.min(nBins - 1, Math.round((1000 * N_FFT) / rate));
  const tonalDims = Math.max(1, tonalHi - tonalLo + 1);
  const fft = new FFT(N_FFT);
  const win = new Float64Array(N_FFT);
  for (let i = 0; i < N_FFT; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  let prev = new Float32Array(nBins);
  const cur = new Float32Array(nBins);
  let next = new Float32Array(nBins);
  const full = new Float32Array(nFrames);
  const mid = new Float32Array(nFrames);
  const low = new Float32Array(nFrames);
  const tonal = new Float32Array(nFrames * tonalDims);
  const half = N_FFT / 2;

  const fill = (buf: Float64Array, frame: number) => {
    const start = frame * HOP - half; // frame centred on frame * HOP
    if (start >= 0 && start + N_FFT <= x.length) {
      for (let i = 0; i < N_FFT; i++) buf[i] = x[start + i] * win[i];
      return;
    }
    for (let i = 0; i < N_FFT; i++) {
      const s = start + i;
      buf[i] = s >= 0 && s < x.length ? x[s] * win[i] : 0;
    }
  };
  const flux = (frame: number, a: Float32Array, b: Float32Array) => {
    let f = 0, m = 0, l = 0;
    for (let k = 1; k < nBins; k++) {
      const d = b[k] - a[k];
      if (d > 0) {
        f += d;
        if (k < midBins) m += d;
        if (k < lowBins) l += d;
      }
    }
    full[frame] = f;
    mid[frame] = m;
    low[frame] = l;
  };
  // Fast natural log of the 2*nBins values in lnBuf (all >= 1), in place. ~1e-4 abs error,
  // several times faster than Math.log1p, which otherwise dominates the STFT cost.
  const lnBuf = new Float32Array(2 * nBins);
  const lnInt = new Int32Array(lnBuf.buffer);
  const fastLn = () => {
    for (let i = 0; i < lnBuf.length; i++) {
      const bits = lnInt[i];
      const e = (bits >> 23) - 127;
      lnInt[i] = (bits & 0x7fffff) | 0x3f800000;
      const m = lnBuf[i];
      const l2 = -1.7417939 + (2.8212026 + (-1.4699568 + (0.44717955 - 0.056570851 * m) * m) * m) * m;
      lnBuf[i] = (e + l2) * Math.LN2;
    }
  };

  for (let fr = 0; fr < nFrames; fr += 2) {
    fill(re, fr);
    if (fr + 1 < nFrames) fill(im, fr + 1);
    else im.fill(0);
    fft.transform(re, im);
    // Unpack two real spectra from one complex FFT, then log-compress.
    for (let k = 0; k < nBins; k++) {
      const nk = (N_FFT - k) & (N_FFT - 1);
      const ar = 0.5 * (re[k] + re[nk]);
      const ai = 0.5 * (im[k] - im[nk]);
      const br = 0.5 * (im[k] + im[nk]);
      const bi = -0.5 * (re[k] - re[nk]);
      const ma = Math.sqrt(ar * ar + ai * ai);
      const mb = Math.sqrt(br * br + bi * bi);
      lnBuf[k] = 1 + LOG_GAIN * ma;
      lnBuf[nBins + k] = 1 + LOG_GAIN * mb;
      if (k >= tonalLo && k < tonalLo + tonalDims) {
        tonal[fr * tonalDims + k - tonalLo] = ma;
        if (fr + 1 < nFrames) tonal[(fr + 1) * tonalDims + k - tonalLo] = mb;
      }
    }
    fastLn();
    for (let k = 0; k < nBins; k++) {
      cur[k] = lnBuf[k];
      next[k] = lnBuf[nBins + k];
    }
    if (fr > 0) flux(fr, prev, cur);
    if (fr + 1 < nFrames) flux(fr + 1, cur, next);
    const t = prev;
    prev = next;
    next = t;
  }
  const frameRate = rate / HOP;
  const w = Math.max(1, Math.round(frameRate * 0.25)); // ±0.25 s local mean
  // Linear-magnitude flux over 40 Hz – 1 kHz: dominated by kick, snare body and bass, where the
  // log flux above weighs broadband hi-hat noise about as much as a kick.
  const lin = new Float32Array(nFrames);
  const linLow = new Float32Array(nFrames);
  const lowDims = Math.max(1, Math.min(tonalDims, lowBins - tonalLo)); // tonal bins below 150 Hz
  for (let n = 1; n < nFrames; n++) {
    let f = 0, fl = 0;
    for (let p = 0, o = n * tonalDims, q = o - tonalDims; p < tonalDims; p++) {
      const d = tonal[o + p] - tonal[q + p];
      if (d > 0) {
        f += d;
        if (p < lowDims) fl += d;
      }
    }
    lin[n] = f;
    linLow[n] = fl;
  }
  return { full: rectify(full, w), mid: rectify(mid, w), low: rectify(low, w), lin: rectify(lin, w), linLow: rectify(linLow, w), tonal, tonalDims, frameRate };
}

function percentile(e: Float32Array, q: number): number {
  if (!e.length) return 0;
  const sorted = Float32Array.from(e).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
}

/** Subtract a centred moving average, then half-wave rectify. */
function rectify(e: Float32Array, w: number): Float32Array {
  const n = e.length;
  const cs = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cs[i + 1] = cs[i] + e[i];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n, i + w + 1);
    const v = e[i] - (cs[b] - cs[a]) / (b - a);
    out[i] = v > 0 ? v : 0;
  }
  return out;
}

function autocorr(e: Float32Array, maxLag: number): Float64Array {
  const n = e.length;
  const ac = new Float64Array(maxLag + 2);
  for (let l = 0; l <= maxLag + 1 && l < n; l++) {
    let s = 0;
    for (let i = 0, j = l; j < n; i++, j++) s += e[i] * e[j];
    ac[l] = s / (n - l);
  }
  return ac;
}

function interp(a: ArrayLike<number>, x: number): number {
  const i = Math.floor(x);
  if (i < 0 || i + 1 >= a.length) return 0;
  const f = x - i;
  return a[i] * (1 - f) + a[i + 1] * f;
}

/** Fold the envelope onto one beat period (in frames); returns a circularly smoothed histogram. */
function fold(e: Float32Array, period: number, out: Float64Array): void {
  const B = out.length;
  const tmp = new Float64Array(B);
  const inv = 1 / period;
  for (let n = 0; n < e.length; n++) {
    const v = e[n];
    if (v === 0) continue;
    let ph = n * inv;
    ph = (ph - Math.floor(ph)) * B;
    const b0 = Math.floor(ph);
    const f = ph - b0;
    tmp[b0 % B] += v * (1 - f);
    tmp[(b0 + 1) % B] += v * f;
  }
  for (let b = 0; b < B; b++) out[b] = 0.25 * tmp[(b + B - 1) % B] + 0.5 * tmp[b] + 0.25 * tmp[(b + 1) % B];
}

function peakOf(h: Float64Array): { bin: number; value: number } {
  let bin = 0;
  for (let b = 1; b < h.length; b++) if (h[b] > h[bin]) bin = b;
  return { bin, value: h[bin] };
}

/** Peak of the folded envelope with sub-bin (parabolic) precision, as a phase in [0, 1). */
function refinedPhase(h: Float64Array, bin: number): number {
  const B = h.length;
  const a = h[(bin + B - 1) % B], b = h[bin], c = h[(bin + 1) % B];
  const den = a - 2 * b + c;
  const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
  const ph = (bin + d) / B;
  return ph - Math.floor(ph);
}

function prior(bpm: number): number {
  const o = Math.log2(bpm / PRIOR_CENTER) / PRIOR_SIGMA_OCT;
  return Math.exp(-0.5 * o * o);
}

/** Sum of the envelope (max within ±1 frame) at times phaseFrames + k*period for k ≡ j mod m. */
function sumAtBeats(e: Float32Array, start: number, period: number, m: number, j: number): number {
  let s = 0;
  let pos = start + j * period;
  const step = period * m;
  while (pos - step >= 0) pos -= step;
  for (; pos < e.length; pos += step) {
    const i = Math.round(pos);
    let v = 0;
    for (let k = i - 1; k <= i + 1; k++) if (k >= 0 && k < e.length && e[k] > v) v = e[k];
    s += v;
  }
  return s;
}

/**
 * Harmonic change at each beat: L1 distance between the normalised low/mid spectrum of the beat
 * interval starting there and of the previous one (skipping each beat's first quarter, where the
 * drum transient sits). Chords and bass notes usually change on downbeats.
 */
function tonalNovelty(tonal: Float32Array, dims: number, nFrames: number, start: number, period: number): { first: number; nov: Float64Array } {
  let first = start;
  while (first - period >= 0) first -= period;
  const nBeats = Math.max(0, Math.floor((nFrames - first) / period));
  const nov = new Float64Array(nBeats);
  let prev = new Float64Array(dims);
  let c = new Float64Array(dims);
  let hasPrev = false;
  for (let b = 0; b < nBeats; b++) {
    c.fill(0);
    const a = Math.max(0, Math.ceil(first + (b + 0.25) * period)), e = Math.min(nFrames, Math.ceil(first + (b + 1) * period));
    for (let n = a; n < e; n++) for (let p = 0, o = n * dims; p < dims; p++) c[p] += tonal[o + p];
    let sum = 0;
    for (let p = 0; p < dims; p++) sum += c[p];
    if (!(sum > 0)) {
      hasPrev = false;
      continue;
    }
    for (let p = 0; p < dims; p++) c[p] /= sum;
    if (hasPrev) {
      let d = 0;
      for (let p = 0; p < dims; p++) d += Math.abs(c[p] - prev[p]);
      nov[b] = d;
    }
    const t = prev;
    prev = c;
    c = t;
    hasPrev = true;
  }
  return { first, nov };
}

/** Each element's relative excess over the mean (0 when all equal or all zero). */
function excess(v: number[]): number[] {
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return v.map((x) => (m > 0 ? x / m - 1 : 0));
}

/**
 * The detector's input: a mono mix decimated to ~5.5 kHz. Run this on the main thread and post
 * only its (small) result to the analysis worker instead of copying the full-rate PCM.
 * Returns null for empty input or an invalid sample rate.
 */
export function downmixForTempo(channels: Float32Array[], sampleRate: number): { samples: Float32Array; sampleRate: number } | null {
  if (!channels.length || !(sampleRate > 0)) return null;
  const factor = Math.max(1, Math.round(sampleRate / TARGET_RATE));
  return { samples: downmix(channels, factor), sampleRate: sampleRate / factor };
}

/**
 * Detects tempo, beat phase and downbeat from decoded PCM (any rate, any channel count).
 * Returns null when there is no steady beat to report: empty, silent or very short (< 3 s)
 * audio, beatless material (sustained tones, drones) and failed analysis. Callers must not
 * invent a tempo in that case.
 */
export function detectTempo(channels: Float32Array[], sampleRate: number, diag?: TempoDiagnostics): BeatGrid | null {
  const m = downmixForTempo(channels, sampleRate);
  return m ? detectTempoMono(m.samples, m.sampleRate, diag) : null;
}

/** Intermediate values for tests and tuning. */
export type TempoDiagnostics = Record<string, number>;

/**
 * Transient strength (see detectTempoMono) below which there is no beat to track. Measured:
 * sines 0–1.4, three-tone drone 13.5, white noise 13.8; the fixture song 50, drum grooves 75–250.
 */
const TRANSIENT_FLOOR = 18;
/** Transient strength at and above which the confidence is not reduced. */
const TRANSIENT_FULL = 40;
/** Weak/strong mid-band (kick+snare) ratio between alternate beats below which the tempo is halved. */
const HALF_RATIO = 0.3;
/** Strong beats count as alternating kick/snare when their 40 Hz–1 kHz energies are within this ratio… */
const ALT_LIN_MIN = 0.3;
/** …while their < 150 Hz (kick) energies differ by more than this ratio. */
const ALT_LOW_MAX = 0.5;

const ratio = (a: number, b: number) => (Math.max(a, b) > 0 ? Math.min(a, b) / Math.max(a, b) : 1);

/** detectTempo on a mono signal already at the detector's rate (see downmixForTempo). */
export function detectTempoMono(x: Float32Array, rate: number, diag?: TempoDiagnostics): BeatGrid | null {
  if (!(rate > 0) || x.length < rate * 3) return null; // need a few beats at least
  let peak = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > peak) peak = a;
  }
  if (!(peak > 1e-4)) return null; // silence (or NaN input)

  const { full, mid, low, lin, linLow, tonal, tonalDims, frameRate } = onsetEnvelopes(x, rate);
  let total = 0;
  for (let i = 0; i < full.length; i++) total += full[i];
  if (!(total > 1e-6) || !Number.isFinite(total)) return null;
  // Transient strength: the 99th percentile of the rectified log flux. Log compression makes it
  // nearly level-independent; music with any percussion or note attacks reaches several times the
  // values that steady tones, drones or noise produce from their random/periodic ripple.
  const transient = percentile(full, 0.99);
  if (diag) diag.transient = transient;
  if (!(transient >= TRANSIENT_FLOOR)) return null;

  // --- coarse tempo: comb over autocorrelation harmonics, with prior ---
  const HARM = 4;
  const maxPeriod = (frameRate * 60) / MIN_BPM;
  const ac = autocorr(full, Math.ceil(maxPeriod * HARM) + 1);
  let bestBpm = PRIOR_CENTER, bestScore = -Infinity, sumScore = 0, nScore = 0;
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 0.25) {
    const p = (frameRate * 60) / bpm;
    let c = 0;
    for (let k = 1; k <= HARM; k++) c += Math.max(interp(ac, k * p - 1), interp(ac, k * p), interp(ac, k * p + 1));
    const s = c * prior(bpm);
    sumScore += s;
    nScore++;
    if (s > bestScore) { bestScore = s; bestBpm = bpm; }
  }

  const hist = new Float64Array(FOLD_BINS);
  // --- fine BPM: maximise the phase-folded onset peak over the whole song ---
  const refine = (center: number) => {
    let bb = center, bv = -Infinity;
    const scan = (lo: number, hi: number, step: number) => {
      const from = bb;
      for (let bpm = Math.max(MIN_BPM * 0.97, from + lo); bpm <= Math.min(MAX_BPM * 1.03, from + hi) + 1e-9; bpm += step) {
        fold(full, (frameRate * 60) / bpm, hist);
        const v = peakOf(hist).value;
        if (v > bv) { bv = v; bb = bpm; }
      }
    };
    const span = Math.max(1.5, center * 0.03);
    scan(-span, span, 0.05);
    scan(-0.06, 0.06, 0.01);
    return { bpm: Math.round(bb * 100) / 100, peak: bv };
  };
  let best = refine(bestBpm);

  // --- 3:2 check: the comb + prior can land on 2/3 or 3/2 of the tempo when off-beats are busy.
  // At the true tempo every beat lines up with the grid, so the folded peak is clearly higher.
  for (const r of [1.5, 2 / 3]) {
    const t = best.bpm * r;
    if (t < MIN_BPM || t > MAX_BPM) continue;
    const alt = refine(t);
    if (alt.peak > best.peak * 1.25) best = alt;
  }

  // Octave ambiguity (0 = clear, 1 = the other octave is about as likely); lowers the confidence.
  let octaveDoubt = 0;

  // --- octave check: off-beats (below 1.5 kHz, so hi-hats barely count) about as strong as
  // the beats => the tempo is twice as fast (e.g. 174 BPM drum & bass rather than 87).
  const midEnergy = mid.reduce((a, b) => a + b, 0);
  const lowEnergy = low.reduce((a, b) => a + b, 0);
  const linEnergy = lin.reduce((a, b) => a + b, 0);
  const linLowEnergy = linLow.reduce((a, b) => a + b, 0);
  const octaveEnv = linEnergy > 0 ? lin : midEnergy > 0.05 * total ? mid : full;
  let doubled = false;
  if (best.bpm * 2 <= MAX_BPM) {
    // Kick/snare energy on the beats vs on the off-beats (beat phase from the full-band fold).
    const p = (frameRate * 60) / best.bpm;
    fold(full, p, hist);
    const ph = refinedPhase(hist, peakOf(hist).bin) * p;
    const r = ratio(sumAtBeats(octaveEnv, ph, p, 1, 0), sumAtBeats(octaveEnv, ph + p / 2, p, 1, 0));
    if (diag) diag.doubleRatio = r;
    if (r > 0.8) {
      best = refine(best.bpm * 2);
      doubled = true;
    } else if (r > 0.55) octaveDoubt = Math.max(octaveDoubt, (r - 0.55) / 0.25);
  }

  // --- half-tempo check: with busy 8th-note hats, slow songs (70–90 BPM) score best at twice
  // their tempo. At the true tempo the kick and snare (below 1.5 kHz) land on every beat; at
  // twice the tempo they land on alternate beats only, with nothing but hats in between.
  if (!doubled && best.bpm > 110 && best.bpm / 2 >= MIN_BPM && linEnergy > 0) {
    const p = (frameRate * 60) / best.bpm;
    fold(full, p, hist);
    const ph = refinedPhase(hist, peakOf(hist).bin) * p;
    const a = sumAtBeats(lin, ph, p, 2, 0), b = sumAtBeats(lin, ph, p, 2, 1);
    const r = ratio(a, b);
    // Kick/snare only on alternate beats is not enough on its own: a kick on every bar with
    // quarter-note clicks/hats looks the same. Halve only when the strong beats themselves
    // alternate between two kinds of hit (kick, then snare: a backbeat at half the tempo), i.e.
    // their low band (< 150 Hz) differs a lot while their overall kick/snare energy does not.
    const strong = a >= b ? 0 : 1;
    let alternating = 0;
    if (linLowEnergy > 0) {
      for (const m of [4, 8]) {
        const lr = ratio(sumAtBeats(lin, ph, p, m, strong), sumAtBeats(lin, ph, p, m, strong + m / 2));
        const kr = ratio(sumAtBeats(linLow, ph, p, m, strong), sumAtBeats(linLow, ph, p, m, strong + m / 2));
        if (diag) Object.assign(diag, { [`lr${m}`]: lr, [`kr${m}`]: kr });
        if (lr > ALT_LIN_MIN && kr < ALT_LOW_MAX) alternating = Math.max(alternating, 1);
      }
    }
    if (diag) diag.halfRatio = r;
    if (r < HALF_RATIO && alternating) {
      const half = refine(best.bpm / 2);
      if (Math.abs(half.bpm * 2 - best.bpm) < 0.02 * best.bpm) best = half;
      octaveDoubt = Math.max(octaveDoubt, r / HALF_RATIO - 0.5);
    } else if (r < HALF_RATIO) octaveDoubt = Math.max(octaveDoubt, 0.3);
    else if (r < 2 * HALF_RATIO) octaveDoubt = Math.max(octaveDoubt, 1 - (r - HALF_RATIO) / HALF_RATIO);
  }
  bestBpm = best.bpm;

  const period = (frameRate * 60) / bestBpm;
  fold(full, period, hist);
  const pk = peakOf(hist);
  let phaseFrames = refinedPhase(hist, pk.bin) * period;

  // --- beat vs off-beat: the full-band peak can lock onto loud off-beat hats or skanks. The beat
  // is where the kick and snare are (low and mid bands, each normalised by its total).
  let phaseDoubt = 0;
  if (linEnergy > 0 && lowEnergy > 0) {
    const score = (ph: number) => sumAtBeats(lin, ph, period, 1, 0) / linEnergy + sumAtBeats(low, ph, period, 1, 0) / lowEnergy;
    const on = score(phaseFrames), off = score(phaseFrames + period / 2);
    if (diag) diag.offbeatRatio = on > 0 ? off / on : 0;
    if (off > on * 1.05) phaseFrames = (phaseFrames + period / 2) % period;
    const r = Math.max(on, off) > 0 ? Math.min(on, off) / Math.max(on, off) : 1;
    if (r > 0.8) phaseDoubt = (r - 0.8) / 0.2;
  }

  // --- downbeat: most low-frequency (kick) onset energy plus most harmonic change ---
  const dbEnv = lowEnergy > 1e-6 ? low : full;
  const kick: number[] = [];
  for (let j = 0; j < BEATS_PER_BAR; j++) kick.push(sumAtBeats(dbEnv, phaseFrames, period, BEATS_PER_BAR, j));
  const { first: noveltyFirst, nov } = tonalNovelty(tonal, tonalDims, full.length, phaseFrames, period);
  const harm = new Array<number>(BEATS_PER_BAR).fill(0);
  const counts = new Array<number>(BEATS_PER_BAR).fill(0);
  // Beat b of the novelty array sits at noveltyFirst + b*period; map it to its class relative to phaseFrames.
  const offset = Math.round((noveltyFirst - phaseFrames) / period);
  for (let b = 1; b < nov.length; b++) {
    const j = (((b + offset) % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR;
    harm[j] += nov[b];
    counts[j]++;
  }
  for (let j = 0; j < BEATS_PER_BAR; j++) harm[j] = counts[j] ? harm[j] / counts[j] : 0;
  const kx = excess(kick), hx = excess(harm);

  let bestJ = 0, bestJv = -Infinity;
  for (let j = 0; j < BEATS_PER_BAR; j++) {
    const v = kx[j] + hx[j];
    if (v > bestJv + 1e-12) { bestJv = v; bestJ = j; }
  }

  // --- confidence: prominence of the folded peak and of the tempogram peak ---
  let mean = 0;
  for (let b = 0; b < FOLD_BINS; b++) mean += hist[b];
  mean /= FOLD_BINS;
  const foldRatio = mean > 0 ? pk.value / mean : 1;
  const combRatio = sumScore > 0 ? bestScore / (sumScore / nScore) : 1;
  const c1 = Math.min(1, Math.max(0, (foldRatio - 1.3) / 3));
  const c2 = Math.min(1, Math.max(0, (combRatio - 1.1) / 1.5));
  // Prominence alone can't see weak onsets or octave/off-beat errors, so scale it down for those.
  const onsetFactor = Math.min(1, (transient - TRANSIENT_FLOOR) / (TRANSIENT_FULL - TRANSIENT_FLOOR));
  const doubtFactor = 1 - 0.45 * Math.min(1, Math.max(0, octaveDoubt)) - 0.35 * Math.min(1, phaseDoubt);
  if (diag) Object.assign(diag, { foldRatio, combRatio, onsetFactor, octaveDoubt, phaseDoubt });
  const confidence = Math.round(Math.min(1, Math.max(0, (0.6 * c1 + 0.4 * c2) * onsetFactor * doubtFactor)) * 100) / 100;

  const beatSec = 60 / bestBpm;
  const barSec = beatSec * BEATS_PER_BAR;
  let firstBeat = (phaseFrames + bestJ * period) / frameRate + ENVELOPE_LATENCY_SEC;
  firstBeat = ((firstBeat % barSec) + barSec) % barSec;
  if (firstBeat >= barSec - 1e-9) firstBeat = 0;
  if (!Number.isFinite(firstBeat) || !Number.isFinite(bestBpm)) return null;
  return { bpm: bestBpm, firstBeat, beatsPerBar: BEATS_PER_BAR, confidence };
}
