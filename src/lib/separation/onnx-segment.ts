/**
 * Runs ONE HTDemucs inference window (any single-stem specialist: drums, bass, vocals, other): STFT in TypeScript -> ONNX network -> iSTFT + time branch.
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

  return async function inferSegment(window: Float32Array[]): Promise<Float32Array[]> {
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
    const specOut = out[model.outputs.spec];
    const waveOut = out[model.outputs.wave];
    const s = (await specOut.getData()) as Float32Array;
    const w = (await waveOut.getData()) as Float32Array;
    const stem: Float32Array[] = [];
    for (let c = 0; c < 2; c++) {
      const ch = w.slice(c * L, (c + 1) * L);
      ispec(s.subarray(2 * c * plane, (2 * c + 1) * plane), s.subarray((2 * c + 1) * plane, (2 * c + 2) * plane), T, L, ch, true);
      stem.push(ch);
    }
    specOut.dispose();
    waveOut.dispose();
    return stem;
  };
}
