export type QualityMode = "fast" | "balanced" | "high";
export type Backend = "webgpu" | "wasm";

/** Instruments a fine-tuned HTDemucs specialist can isolate (and so remove). */
export type Instrument = "drums" | "bass" | "vocals" | "other";
export const INSTRUMENTS: readonly Instrument[] = ["drums", "bass", "vocals", "other"] as const;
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
  /** Instruments to separate in this job (non-empty, in INSTRUMENTS order). */
  instruments: Instrument[];
}
