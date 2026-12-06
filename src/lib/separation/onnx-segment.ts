/**
 * Runs ONE HTDemucs inference window: STFT in TypeScript -> ONNX network -> iSTFT + time branch,
 * once per output stem. Works for the single-stem specialists (drums, bass, vocals, other) and
 * the multi-output 6-source model (guitar + piano from one run); stems come back in
 * `model.outputs` order.
 * Mirrors scripts/model/validate.py `run_segment`, which matches PyTorch Demucs to 86 dB.
 */
import type * as Ort from "onnxruntime-web";
import { ispec, spec } from "@/lib/dsp/stft";
import type { ModelConfig } from "./model-config";

export function createSegmentRunner(ort: typeof Ort, session: Ort.InferenceSession, model: ModelConfig) {
  const { segmentLength: L, nFreqs: F, nFrames: T } = model;
  const plane = F * T;
  const wave = new Float32Array(2 * L);
  const mag = new Float32Array(4 * plane);

  return async function inferSegment(window: Float32Array[]): Promise<Float32Array[][]> {
    for (let c = 0; c < 2; c++) {
      wave.set(window[c], c * L);
      const z = spec(window[c]);
      if (z.frames !== T) throw new Error(`unexpected frame count ${z.frames}`);
      // complex-as-channels: [L.re, L.im, R.re, R.im]
      mag.set(z.re, (2 * c) * plane);
      mag.set(z.im, (2 * c + 1) * plane);
    }
    const feeds: Record<string, Ort.Tensor> = {
      [model.inputs.wave]: new ort.Tensor("float32", wave, [1, 2, L]),
      [model.inputs.spec]: new ort.Tensor("float32", mag, [1, 4, F, T]),
    };
    const out = await session.run(feeds);
    const stems: Float32Array[][] = [];
    try {
      for (const o of model.outputs) {
        const specOut = out[o.spec];
        const waveOut = out[o.wave];
        if (!specOut || !waveOut) throw new Error(`model output ${o.spec}/${o.wave} is missing`);
        const s = (await specOut.getData()) as Float32Array;
        const w = (await waveOut.getData()) as Float32Array;
        const stem: Float32Array[] = [];
        for (let c = 0; c < 2; c++) {
          const ch = w.slice(c * L, (c + 1) * L);
          ispec(s.subarray(2 * c * plane, (2 * c + 1) * plane), s.subarray((2 * c + 1) * plane, (2 * c + 2) * plane), T, L, ch, true);
          stem.push(ch);
        }
        stems.push(stem);
      }
    } finally {
      // Free every output tensor (also any the config does not read) as soon as possible.
      for (const t of Object.values(out)) t.dispose();
    }
    return stems;
  };
}
