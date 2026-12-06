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

/** Runs a single-stem network on a full-length window ([2][segmentLength]) and returns the stem for it. */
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
 * Runs a multi-output network on a full-length window ([2][segmentLength]) and returns one
 * stereo estimate per stem ([stem][2][segmentLength]), always the same number of stems.
 */
export type InferStems = (window: Float32Array[]) => Promise<Float32Array[][]>;

/**
 * Extract the drum stem (or whatever single stem `infer` returns) from stereo audio at the model
 * sample rate. See extractStems.
 */
export async function extractDrums(input: Float32Array[], infer: InferSegment, opts: ExtractOptions): Promise<Float32Array[]> {
  const [stem] = await extractStems(input, async (w) => [await infer(w)], 1, opts);
  return stem;
}

/**
 * Extract `stemCount` stems from stereo audio at the model sample rate with one pass of a
 * multi-output network (e.g. guitar + piano from the 6-source model): every window is inferred
 * once and each output is overlap-added into its own stem.
 * Mirrors demucs.separate: normalise by the mono reference mean/std, apply, de-normalise.
 *
 * Memory: besides the input, only the output channels (2 per stem; with shifts, 2 more per stem
 * of scratch) and one shared weight-sum array are full-length. The normalised (and shift-padded)
 * signal is never materialised: each window is normalised as it is cut out, and the overlap-add
 * accumulates straight into the output. The arithmetic is unchanged, so results are
 * bit-identical to the straightforward version.
 */
export async function extractStems(input: Float32Array[], infer: InferStems, stemCount: number, opts: ExtractOptions): Promise<Float32Array[][]> {
  if (input.length !== 2) throw new Error("extractStems expects stereo input");
  if (!(stemCount >= 1)) throw new Error("extractStems needs at least one stem");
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
  const pair = () => [new Float32Array(n), new Float32Array(n)];
  const out = Array.from({ length: stemCount }, pair);
  const offsets = shiftOffsets(opts.shifts, opts.maxShift);
  const wsum = new Float32Array(n);
  let pass: Float32Array[][] | null = null;

  for (let p = 0; p < offsets.length; p++) {
    // Shifted signal: padded by maxShift on the left (zeros), starting at shiftOff.
    // shifted[i] = norm[i - (maxShift - shiftOff)]
    const lead = opts.maxShift - offsets[p];
    // The first pass accumulates directly into the (still all-zero) output; later passes use
    // scratch pairs and are added afterwards, exactly like `out += pass`.
    const acc = p === 0 ? out : (pass ??= Array.from({ length: stemCount }, pair));
    if (p > 0) for (const st of acc) for (const ch of st) ch.fill(0);
    await applySplit(input, mean, std, lead, n + lead, acc, wsum, infer, opts, () => {
      done++;
      opts.onSegment?.(done, total);
    });
    if (p > 0) {
      for (let k = 0; k < stemCount; k++) {
        for (let c = 0; c < 2; c++) {
          const o = out[k][c], r = acc[k][c];
          for (let i = 0; i < n; i++) o[i] += r[i];
        }
      }
    }
  }
  pass = null;
  const scale = 1 / offsets.length;
  for (const st of out) {
    for (let c = 0; c < 2; c++) {
      const o = st[c];
      for (let i = 0; i < n; i++) o[i] = o[i] * scale * std + mean;
    }
  }
  return out;
}

/**
 * apply_model(split=True) over a virtual signal = `lead` zeros followed by the normalised `src`
 * ((src - mean) / std). Writes the weight-normalised estimate of every stem for virtual samples
 * [lead, length) into `acc[stem]` (length = length - lead, zero on entry); the leading padding is
 * cropped away by the caller anyway, so it is never stored.
 */
async function applySplit(
  src: Float32Array[],
  mean: number,
  std: number,
  lead: number,
  length: number,
  acc: Float32Array[][],
  wsum: Float32Array,
  infer: InferStems,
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
    if (est.length !== acc.length) throw new Error(`model returned ${est.length} stems, expected ${acc.length}`);
    // Samples of this chunk that land in the kept range [lead, length).
    const i0 = Math.max(0, lead - offset);
    for (let k = 0; k < acc.length; k++) {
      for (let c = 0; c < 2; c++) {
        const o = acc[k][c], e = est[k][c];
        for (let i = i0; i < chunkLen; i++) o[offset + i - lead] += plan.weight[i] * e[start + i];
      }
    }
    for (let i = i0; i < chunkLen; i++) wsum[offset + i - lead] += plan.weight[i];
    tick();
  }
  for (const st of acc) {
    for (let c = 0; c < 2; c++) {
      const o = st[c];
      for (let i = 0; i < n; i++) o[i] /= wsum[i];
    }
  }
}
