export type QualityMode = "fast" | "balanced" | "high";
export type Backend = "webgpu" | "wasm";

/**
 * Instruments the app can isolate (and so remove). drums/bass/vocals/other come from the four
 * fine-tuned HTDemucs specialists; guitar and piano both come from one run of the 6-source
 * HTDemucs. "other" already contains guitar and piano (see resolveSelection in
 * lib/instrument-labels.ts for how overlapping selections are handled).
 */
export type Instrument = "drums" | "bass" | "vocals" | "guitar" | "piano" | "other";
/** Canonical order: picker cards, job order, export filename suffixes. */
export const INSTRUMENTS: readonly Instrument[] = ["drums", "bass", "vocals", "guitar", "piano", "other"] as const;
/** Separated stems at the file's native sample rate and channel count. */
export type StemSet = Partial<Record<Instrument, Float32Array[]>>;

export type ProcessingStage =
  | "idle"
  | "loading-audio"
  | "preparing"
  | "loading-model"
  | "analysing"
  | "separating"
  | "reconstructing"
  | "finalising"
  | "complete"
  | "cancelled"
  | "error";

export interface ProcessingProgress {
  stage: ProcessingStage;
  /** 0..1 progress within the whole job, derived from real work units. */
  fraction: number;
  message: string;
  /** Seconds remaining, only when it can be estimated from measured throughput. */
  etaSec?: number;
  /** Model download progress, bytes. */
  download?: { loaded: number; total: number; fromCache: boolean };
  segment?: { done: number; total: number };
  backend?: Backend;
  /** Instrument currently being separated, and its position in the job (1-based). */
  instrument?: { id: Instrument; index: number; count: number };
}

export interface SeparationOptions {
  quality: QualityMode;
  /** Preferred backend; falls back to wasm if WebGPU fails. */
  backend: "auto" | Backend;
  /**
   * Instruments to separate in this job (non-empty, in INSTRUMENTS order). A model that outputs
   * several stems (guitar + piano) delivers all of them even if only one was asked for.
   */
  instruments: Instrument[];
}
