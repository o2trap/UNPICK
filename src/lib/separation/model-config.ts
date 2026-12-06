import { INSTRUMENTS, type Instrument, type QualityMode } from "@/types/separation";

/** Names of one source's two ONNX outputs; the stem is `wave` + iSTFT(`spec`). */
export interface StemOutputs {
  spec: string;
  wave: string;
}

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
  /**
   * The stems one inference run yields, in output order, with their output names. A single-stem
   * specialist has one entry; the 6-source model has two (guitar and piano), so one run over the
   * song produces both stems.
   */
  outputs: readonly ({ stem: Instrument } & StemOutputs)[];
  /**
   * The graph was exported for low memory (head-wise attention, frequency-chunked decoder
   * convolutions, memory-aware node order; scripts/model/reorder_graph.py). ONNX Runtime must
   * then run it with graphOptimizationLevel "disabled": its optimiser would re-fuse and reorder
   * the nodes (peak ≈ 2.2 GB instead of ≈ 1.2 GB) and up-cast the fp16 weights (≈ 180 MB more).
   */
  lowMemoryGraph?: boolean;
}

/** A downloadable model as the app uses it: what it yields, its size and a display label. */
export interface StemModelConfig extends ModelConfig {
  /** Short display name, e.g. "Drums" or "Guitar + piano". */
  label: string;
  /** Bytes of all parts (manifest.json `totalBytes`). */
  totalBytes: number;
  /** Instruments this model yields from one run (the stems of `outputs`, in order). */
  stems: readonly Instrument[];
}

const HTDEMUCS_COMMON = {
  license: "MIT",
  sampleRate: 44100,
  segmentLength: 343980, // 7.8 s, the HTDemucs training segment
  nFreqs: 2048,
  nFrames: 336,
  inputs: { wave: "mix", spec: "mag" },
  lowMemoryGraph: true,
} as const;

function outputsFor(stems: readonly Instrument[]): ModelConfig["outputs"] {
  return stems.map((stem) => ({ stem, spec: `${stem}_spec`, wave: `${stem}_wave` }));
}

function htdemucsFt(inst: Instrument, label: string, totalBytes: number): StemModelConfig {
  return {
    ...HTDEMUCS_COMMON,
    label,
    totalBytes,
    stems: [inst],
    id: `htdemucs-ft-${inst}-v2`,
    name: `HTDemucs v4 · fine-tuned ${inst} (Meta, MIT)`,
    path: `htdemucs-ft-${inst}-v2`,
    outputs: outputsFor([inst]),
  };
}

/**
 * Meta's 6-source HTDemucs (htdemucs_6s), exported with only its guitar and piano outputs. One
 * network, one run: it yields both stems, so separating either one caches the other as well.
 * Demucs itself notes that the piano source is weak (bleed and artefacts); guitar is moderate.
 */
export const HTDEMUCS_6S: StemModelConfig = {
  ...HTDEMUCS_COMMON,
  label: "Guitar + piano",
  totalBytes: 60150820,
  stems: ["guitar", "piano"],
  id: "htdemucs-6s-v2",
  name: "HTDemucs v4 · 6 sources, guitar + piano (Meta, MIT)",
  path: "htdemucs-6s-v2",
  outputs: outputsFor(["guitar", "piano"]),
};

/** Every downloadable model, each listed once (the unit of download, caching and inference). */
export const SEPARATION_MODELS: readonly StemModelConfig[] = [
  htdemucsFt("drums", "Drums", 90719414),
  htdemucsFt("bass", "Bass", 90719405),
  htdemucsFt("vocals", "Vocals", 90719426),
  HTDEMUCS_6S,
  htdemucsFt("other", "Other (guitars, keys, synths)", 90719414),
];

/**
 * The model that yields each instrument: one fine-tuned specialist each for drums, bass, vocals
 * and other (the four networks of `htdemucs_ft`); guitar and piano share HTDEMUCS_6S (the same
 * object, so `STEM_MODELS.guitar === STEM_MODELS.piano`).
 */
export const STEM_MODELS: Record<Instrument, StemModelConfig> = Object.fromEntries(
  SEPARATION_MODELS.flatMap((m) => m.stems.map((i) => [i, m] as const)),
) as Record<Instrument, StemModelConfig>;

/** Sanity: every instrument has exactly one model. */
for (const i of INSTRUMENTS) if (!STEM_MODELS[i]) throw new Error(`No separation model for ${i}`);

/** One inference pass over the song: a model and every stem it will yield. */
export interface ModelRun {
  model: StemModelConfig;
  /** All stems the run yields (also the ones not asked for: they come for free). */
  stems: readonly Instrument[];
  /** The asked-for instruments this run covers. */
  requested: Instrument[];
}

/**
 * Groups instruments into model runs, in canonical order of each model's first requested
 * instrument; every model runs at most once. ["guitar","piano"] → one run;
 * ["drums","piano"] → drums specialist, then the 6-source model (yielding guitar too).
 */
export function planModelRuns(instruments: readonly Instrument[]): ModelRun[] {
  const wanted = new Set(instruments);
  const runs: ModelRun[] = [];
  for (const inst of INSTRUMENTS) {
    if (!wanted.has(inst)) continue;
    const model = STEM_MODELS[inst];
    const run = runs.find((r) => r.model === model);
    if (run) run.requested.push(inst);
    else runs.push({ model, stems: model.stems, requested: [inst] });
  }
  return runs;
}

/** Distinct models needed for `instruments`, in run order. */
export function modelsFor(instruments: readonly Instrument[]): StemModelConfig[] {
  return planModelRuns(instruments).map((r) => r.model);
}

/** Bytes to download for `instruments`, each model counted once; `cached(model)` skips models already stored. */
export function downloadBytesFor(instruments: readonly Instrument[], cached: (model: StemModelConfig) => boolean = () => false): number {
  return modelsFor(instruments).reduce((sum, m) => sum + (cached(m) ? 0 : m.totalBytes), 0);
}

/** Every stem the runs for `instruments` produce (requested ones plus their free companions), canonical order. */
export function producedStems(instruments: readonly Instrument[]): Instrument[] {
  const set = new Set(planModelRuns(instruments).flatMap((r) => r.stems));
  return INSTRUMENTS.filter((i) => set.has(i));
}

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
  fast: { label: "Fast", overlap: 0.1, shifts: 1, description: "10% overlap between segments. Quickest, with a few more artefacts at segment edges." },
  balanced: { label: "Balanced", overlap: 0.25, shifts: 1, description: "25% overlap. This is the setting Demucs uses by default." },
  high: { label: "High Quality", overlap: 0.25, shifts: 2, description: "25% overlap, run twice with a small time shift and averaged. About twice as slow." },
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
