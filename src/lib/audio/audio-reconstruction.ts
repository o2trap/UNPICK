/**
 * Builds the final drumless signal from the original mix and the extracted drum stem, applying
 * the user's settings. Pure functions: used by the export worker and the unit tests.
 */
import { dbToGain, peakOf } from "./audio-buffer-utils";
import { integratedLoudness } from "./loudness";

export type RenderSource = "drumless" | "drums" | "original";

export interface RenderSettings {
  source: RenderSource;
  /** 0..1: fraction of the estimated drum stem removed. */
  drumReduction: number;
  /** Output gain in dB. */
  outputGainDb: number;
  /** true: keep the original stereo image; false: fold to mono (both channels identical). */
  preserveStereo: boolean;
  /** Normalise integrated loudness to `targetLufs`, limited by the peak ceiling. */
  normalizeLoudness: boolean;
  targetLufs: number;
  fadeInSec: number;
  fadeOutSec: number;
}

export const DEFAULT_RENDER: RenderSettings = {
  source: "drumless",
  drumReduction: 1,
  outputGainDb: 0,
  preserveStereo: true,
  normalizeLoudness: false,
  targetLufs: -14,
  fadeInSec: 0,
  fadeOutSec: 0,
};

/** Highest sample peak allowed in exports (-0.3 dBFS) to avoid clipping on decode/conversion. */
export const PEAK_CEILING = 0.966;

export interface RenderReport {
  appliedGainDb: number;
  peakLimited: boolean;
  loudnessLufs?: number;
}

export function render(
  original: Float32Array[],
  drums: Float32Array[],
  sampleRate: number,
  s: RenderSettings,
): { channels: Float32Array[]; report: RenderReport } {
  const n = original[0].length;
  let out: Float32Array[] = original.map((ch, c) => {
    const d = drums[c] ?? drums[0];
    const o = new Float32Array(n);
    if (s.source === "original") o.set(ch);
    else if (s.source === "drums") o.set(d);
    else {
      const k = s.drumReduction;
      for (let i = 0; i < n; i++) o[i] = ch[i] - k * d[i];
    }
    return o;
  });

  if (!s.preserveStereo && out.length > 1) {
    const mono = new Float32Array(n);
    const k = 1 / out.length;
    for (const ch of out) for (let i = 0; i < n; i++) mono[i] += ch[i] * k;
    out = out.map(() => mono.slice());
  }

  applyFades(out, sampleRate, s.fadeInSec, s.fadeOutSec);

  let gain = dbToGain(s.outputGainDb);
  let loudnessLufs: number | undefined;
  if (s.normalizeLoudness) {
    const l = integratedLoudness(out, sampleRate);
    if (isFinite(l)) {
      loudnessLufs = l;
      gain *= dbToGain(s.targetLufs - l);
    }
  }
  const peak = peakOf(out) * gain;
  let peakLimited = false;
  if (peak > PEAK_CEILING) {
    gain *= PEAK_CEILING / peak; // reduce gain instead of clipping
    peakLimited = true;
  }
  if (gain !== 1) for (const ch of out) for (let i = 0; i < n; i++) ch[i] *= gain;
  return { channels: out, report: { appliedGainDb: 20 * Math.log10(gain), peakLimited, loudnessLufs } };
}

/** Equal-power (sine) fades. */
export function applyFades(channels: Float32Array[], sampleRate: number, fadeIn: number, fadeOut: number): void {
  const n = channels[0]?.length ?? 0;
  const fi = Math.min(n, Math.round(fadeIn * sampleRate));
  const fo = Math.min(n, Math.round(fadeOut * sampleRate));
  for (const ch of channels) {
    for (let i = 0; i < fi; i++) ch[i] *= Math.sin((0.5 * Math.PI * i) / fi);
    for (let i = 0; i < fo; i++) ch[n - 1 - i] *= Math.sin((0.5 * Math.PI * i) / fo);
  }
}
