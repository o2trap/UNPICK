/**
 * Model-agnostic separation driver: normalisation, (optional) shift averaging, segmenting,
 * weighted overlap-add. The actual network is injected as `inferSegment`, so the same code
 * runs in the worker with ONNX Runtime and in unit tests with an analytic stand-in.
 */
import { centredWindow, planSegments, shiftOffsets } from "@/lib/audio/audio-chunking";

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
  const norm = input.map((ch) => {
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) o[i] = (ch[i] - mean) / std;
    return o;
  });

  const total = countSegments(n, opts);
  let done = 0;
  const out = [new Float32Array(n), new Float32Array(n)];
  const offsets = shiftOffsets(opts.shifts, opts.maxShift);

  for (const shiftOff of offsets) {
    // Shifted signal: padded by maxShift on the left (zeros), starting at shiftOff.
    // shifted[i] = norm[i - (maxShift - shiftOff)]
    const lead = opts.maxShift - shiftOff;
    const shiftedLen = n + lead;
    const res = await applySplit(norm, lead, shiftedLen, infer, opts, () => {
      done++;
      opts.onSegment?.(done, total);
    });
    for (let c = 0; c < 2; c++) {
      const o = out[c], r = res[c];
      for (let i = 0; i < n; i++) o[i] += r[i + lead];
    }
  }
  const k = 1 / offsets.length;
  for (let c = 0; c < 2; c++) {
    const o = out[c];
    for (let i = 0; i < n; i++) o[i] = o[i] * k * std + mean;
  }
  return out;
}

/** apply_model(split=True) over a virtual signal = `lead` zeros followed by `src`. */
async function applySplit(
  src: Float32Array[],
  lead: number,
  length: number,
  infer: InferSegment,
  opts: ExtractOptions,
  tick: () => void,
): Promise<Float32Array[]> {
  const plan = planSegments(length, opts.segmentLength, opts.overlap);
  const out = [new Float32Array(length), new Float32Array(length)];
  const wsum = new Float32Array(length);
  const view = lead === 0 ? src : src.map((ch) => {
    const v = new Float32Array(length);
    v.set(ch, lead);
    return v;
  });
  const windowBuf = [new Float32Array(opts.segmentLength), new Float32Array(opts.segmentLength)];
  for (const offset of plan.offsets) {
    if (opts.signal?.aborted) throw new AbortError();
    const chunkLen = Math.min(opts.segmentLength, length - offset);
    const { window, start } = centredWindow(view, offset, chunkLen, opts.segmentLength, windowBuf);
    const est = await infer(window);
    for (let c = 0; c < 2; c++) {
      const o = out[c], e = est[c];
      for (let i = 0; i < chunkLen; i++) o[offset + i] += plan.weight[i] * e[start + i];
    }
    for (let i = 0; i < chunkLen; i++) wsum[offset + i] += plan.weight[i];
    tick();
  }
  for (let c = 0; c < 2; c++) {
    const o = out[c];
    for (let i = 0; i < length; i++) o[i] /= wsum[i];
  }
  return out;
}
