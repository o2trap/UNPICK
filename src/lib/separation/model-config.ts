import type { QualityMode } from "@/types/separation";

/**
 * Static description of a browser-compatible separation model. New models can be added by
 * exporting them with scripts/model/ and registering another entry here.
 */
export interface ModelConfig {
  id: string;
  name: string;
  license: string;
  sampleRate: number;
  /** Samples per inference window. */
  segmentLength: number;
  nFreqs: number;
  nFrames: number;
  /** Directory (relative to the model base URL) containing manifest.json and the parts. */
  path: string;
  inputs: { wave: string; spec: string };
  outputs: { spec: string; wave: string };
}

export const HTDEMUCS_FT_DRUMS: ModelConfig = {
  id: "htdemucs-ft-drums-v1",
  name: "HTDemucs v4 · fine-tuned drums (Meta, MIT)",
  license: "MIT",
  sampleRate: 44100,
  segmentLength: 343980, // 7.8 s, the HTDemucs training segment
  nFreqs: 2048,
  nFrames: 336,
  path: "htdemucs-ft-drums-v1",
  inputs: { wave: "mix", spec: "mag" },
  outputs: { spec: "drums_spec", wave: "drums_wave" },
};

export const DEFAULT_MODEL = HTDEMUCS_FT_DRUMS;

export interface QualityPreset {
  label: string;
  overlap: number;
  shifts: number;
  description: string;
}

/** Every preset runs the same network; they trade time for smoother, averaged estimates. */
export const QUALITY_PRESETS: Record<QualityMode, QualityPreset> = {
  fast: { label: "Fast", overlap: 0.1, shifts: 1, description: "10% segment overlap. Quickest; slightly more edge artefacts." },
  balanced: { label: "Balanced", overlap: 0.25, shifts: 1, description: "25% overlap — the Demucs reference setting." },
  high: { label: "High Quality", overlap: 0.25, shifts: 2, description: "25% overlap plus 2× time-shift averaging. About twice as slow." },
};

/** Demucs' shift trick shifts by up to 0.5 s. */
export const MAX_SHIFT_SEC = 0.5;

/**
 * Base URL for model files. Defaults to the app's own /models/ directory; set
 * NEXT_PUBLIC_MODEL_BASE_URL to serve the (static) weights from a CDN instead. Either way the
 * weights are downloaded to the browser and inference runs locally.
 */
export function modelBaseUrl(): string {
  const env = process.env.NEXT_PUBLIC_MODEL_BASE_URL;
  return (env && env.trim()) || "/models";
}
