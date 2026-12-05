/**
 * Segmenting and overlap-add, reproducing demucs.apply.apply_model(split=True)
 * including TensorChunk.padded() centred context and the `shifts` trick.
 */

export interface SegmentPlan {
  /** Offset of each segment in the (shift-padded) signal. */
  offsets: number[];
  segmentLength: number;
  stride: number;
  /** Triangular cross-fade weight (length = segmentLength). */
  weight: Float32Array;
}

export function triangularWeight(segmentLength: number, transitionPower = 1): Float32Array {
  const w = new Float32Array(segmentLength);
  const half = Math.floor(segmentLength / 2);
  for (let i = 0; i < half; i++) w[i] = i + 1;
  for (let i = half; i < segmentLength; i++) w[i] = segmentLength - i;
  let max = 0;
  for (let i = 0; i < segmentLength; i++) max = Math.max(max, w[i]);
  for (let i = 0; i < segmentLength; i++) w[i] = Math.pow(w[i] / max, transitionPower);
  return w;
}

export function planSegments(length: number, segmentLength: number, overlap: number): SegmentPlan {
  if (overlap < 0 || overlap >= 1) throw new Error("overlap must be in [0, 1)");
  const stride = Math.floor((1 - overlap) * segmentLength);
  const offsets: number[] = [];
  for (let o = 0; o < length; o += stride) offsets.push(o);
  return { offsets, segmentLength, stride, weight: triangularWeight(segmentLength) };
}

/**
 * Copy `length` samples starting at `offset` into a window of `windowLength`, centred like
 * TensorChunk.padded(): real neighbouring audio is used as context, zeros past the edges.
 * Returns the window and where the chunk starts inside it.
 */
export function centredWindow(
  channels: Float32Array[],
  offset: number,
  length: number,
  windowLength: number,
  out?: Float32Array[],
): { window: Float32Array[]; start: number } {
  const total = channels[0].length;
  const delta = windowLength - length;
  const begin = offset - Math.floor(delta / 2);
  const s0 = Math.max(0, begin);
  const s1 = Math.min(total, begin + windowLength);
  const window = out ?? channels.map(() => new Float32Array(windowLength));
  for (let c = 0; c < channels.length; c++) {
    const w = window[c];
    w.fill(0);
    if (s1 > s0) w.set(channels[c].subarray(s0, s1), s0 - begin);
  }
  return { window, start: Math.floor(delta / 2) };
}

/** Deterministic shift offsets for the `shifts` trick (demucs uses random ones). */
export function shiftOffsets(shifts: number, maxShift: number): number[] {
  if (shifts <= 1) return [maxShift]; // offset == maxShift means "no shift"
  return Array.from({ length: shifts }, (_, k) => Math.round(((k + 0.5) / shifts) * maxShift));
}
