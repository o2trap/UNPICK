import type { Instrument, QualityMode } from "@/types/separation";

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
  /**
   * The graph was exported for low memory (head-wise attention, frequency-chunked decoder
   * convolutions, memory-aware node order; scripts/model/reorder_graph.py). ONNX Runtime must
   * then run it with graphOptimizationLevel "disabled": its optimiser would re-fuse and reorder
   * the nodes (peak ≈ 2.2 GB instead of ≈ 1.2 GB) and up-cast the fp16 weights (≈ 180 MB more).
   */
  lowMemoryGraph?: boolean;
}

function htdemucsFt(inst: Instrument, label: string, totalBytes: number): ModelConfig & { instrument: Instrument; label: string; totalBytes: number } {
  return {
    instrument: inst,
    label,
    totalBytes,
    id: `htdemucs-ft-${inst}-v2`,
    name: `HTDemucs v4 · fine-tuned ${inst} (Meta, MIT)`,
    license: "MIT",
    sampleRate: 44100,
    segmentLength: 343980, // 7.8 s, the HTDemucs training segment
    nFreqs: 2048,
    nFrames: 336,
    path: `htdemucs-ft-${inst}-v2`,
    inputs: { wave: "mix", spec: "mag" },
    outputs: { spec: `${inst}_spec`, wave: `${inst}_wave` },
    lowMemoryGraph: true,
  };
}

export type StemModelConfig = ReturnType<typeof htdemucsFt>;

/** One fine-tuned HTDemucs specialist per instrument (the four networks of `htdemucs_ft`). */
export const STEM_MODELS: Record<Instrument, StemModelConfig> = {
  drums: htdemucsFt("drums", "Drums", 90719414),
  bass: htdemucsFt("bass", "Bass", 90719405),
  vocals: htdemucsFt("vocals", "Vocals", 90719426),
  other: htdemucsFt("other", "Other (guitars, keys, synths)", 90719414),
};

export const HTDEMUCS_FT_DRUMS: ModelConfig = STEM_MODELS.drums;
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
