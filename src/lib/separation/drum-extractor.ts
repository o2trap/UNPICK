/**
 * Model-agnostic separation driver: normalisation, (optional) shift averaging, segmenting,
 * weighted overlap-add. The actual network is injected as `inferSegment`, so the same code
 * runs in the worker with ONNX Runtime and in unit tests with an analytic stand-in.
 */
import { planSegments, shiftOffsets } from "@/lib/audio/audio-chunking";

export interface ExtractOptions {
  segmentLength: number;
  overlap: number;
  shifts: number;
  maxShift: number;
  /** Abort between segments. */
  signal?: AbortSignal;
  onSegment?: (done: number, total: number) => void;
}

/** Runs the network on a full-length window ([2][segmentLength]) and returns the drum stem for it. */
export type InferSegment = (window: Float32Array[]) => Promise<Float32Array[]>;

export function countSegments(length: number, o: Pick<ExtractOptions, "segmentLength" | "overlap" | "shifts" | "maxShift">): number {
  const shifts = shiftOffsets(o.shifts, o.maxShift);
  let n = 0;
  for (const off of shifts) {
    const len = length + o.maxShift - off;
    n += planSegments(len, o.segmentLength, o.overlap).offsets.length;
  }
  return n;
}

export class AbortError extends Error {
  constructor() {
    super("Processing was cancelled.");
    this.name = "AbortError";
  }
}

/**
 * Extract the drum stem from stereo audio at the model sample rate.
 * Mirrors demucs.separate: normalise by the mono reference mean/std, apply, de-normalise.
 *
 * Memory: besides the input, only the two output channels and one weight-sum array are
 * full-length. The normalised (and shift-padded) signal is never materialised: each window is
 * normalised as it is cut out, and the overlap-add accumulates straight into the output. The
 * arithmetic is unchanged, so results are bit-identical to the straightforward version.
 */
export async function extractDrums(input: Float32Array[], infer: InferSegment, opts: ExtractOptions): Promise<Float32Array[]> {
  if (input.length !== 2) throw new Error("extractDrums expects stereo input");
  const n = input[0].length;
  // Normalisation (demucs.separate): ref = mean over channels.
  let sum = 0;
  for (let i = 0; i < n; i++) sum += (input[0][i] + input[1][i]) * 0.5;
  const mean = sum / n;
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const d = (input[0][i] + input[1][i]) * 0.5 - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / Math.max(1, n - 1)) || 1;

  const total = countSegments(n, opts);
  let done = 0;
  const out = [new Float32Array(n), new Float32Array(n)];
  const offsets = shiftOffsets(opts.shifts, opts.maxShift);
  const wsum = new Float32Array(n);
  let pass: Float32Array[] | null = null;

  for (let p = 0; p < offsets.length; p++) {
    // Shifted signal: padded by maxShift on the left (zeros), starting at shiftOff.
    // shifted[i] = norm[i - (maxShift - shiftOff)]
    const lead = opts.maxShift - offsets[p];
    // The first pass accumulates directly into the (still all-zero) output; later passes use a
    // scratch pair and are added afterwards, exactly like `out += pass`.
    const acc = p === 0 ? out : (pass ??= [new Float32Array(n), new Float32Array(n)]);
    if (p > 0) {
      acc[0].fill(0);
      acc[1].fill(0);
    }
    await applySplit(input, mean, std, lead, n + lead, acc, wsum, infer, opts, () => {
      done++;
      opts.onSegment?.(done, total);
    });
    if (p > 0) {
      for (let c = 0; c < 2; c++) {
        const o = out[c], r = acc[c];
        for (let i = 0; i < n; i++) o[i] += r[i];
      }
    }
  }
  pass = null;
  const k = 1 / offsets.length;
  for (let c = 0; c < 2; c++) {
    const o = out[c];
    for (let i = 0; i < n; i++) o[i] = o[i] * k * std + mean;
  }
  return out;
}

/**
 * apply_model(split=True) over a virtual signal = `lead` zeros followed by the normalised `src`
 * ((src - mean) / std). Writes the weight-normalised estimate for virtual samples
 * [lead, length) into `acc` (length = length - lead, zero on entry); the leading padding is
 * cropped away by the caller anyway, so it is never stored.
 */
async function applySplit(
  src: Float32Array[],
  mean: number,
  std: number,
  lead: number,
  length: number,
  acc: Float32Array[],
  wsum: Float32Array,
  infer: InferSegment,
  opts: ExtractOptions,
  tick: () => void,
): Promise<void> {
  const plan = planSegments(length, opts.segmentLength, opts.overlap);
  const L = opts.segmentLength;
  const n = length - lead;
  wsum.fill(0);
  const windowBuf = [new Float32Array(L), new Float32Array(L)];
  for (const offset of plan.offsets) {
    if (opts.signal?.aborted) throw new AbortError();
    const chunkLen = Math.min(L, length - offset);
    // TensorChunk.padded(): centre the chunk in the window with real neighbouring context.
    const delta = L - chunkLen;
    const start = Math.floor(delta / 2);
    const begin = offset - start - lead; // window start in `src` coordinates
    const s0 = Math.max(0, begin);
    const s1 = Math.min(n, begin + L);
    for (let c = 0; c < 2; c++) {
      const w = windowBuf[c], ch = src[c];
      w.fill(0);
      for (let i = s0; i < s1; i++) w[i - begin] = (ch[i] - mean) / std;
    }
    const est = await infer(windowBuf);
    // Samples of this chunk that land in the kept range [lead, length).
    const i0 = Math.max(0, lead - offset);
    for (let c = 0; c < 2; c++) {
      const o = acc[c], e = est[c];
      for (let i = i0; i < chunkLen; i++) o[offset + i - lead] += plan.weight[i] * e[start + i];
    }
    for (let i = i0; i < chunkLen; i++) wsum[offset + i - lead] += plan.weight[i];
    tick();
  }
  for (let c = 0; c < 2; c++) {
    const o = acc[c];
    for (let i = 0; i < n; i++) o[i] /= wsum[i];
  }
}
