export type QualityMode = "fast" | "balanced" | "high";
export type Backend = "webgpu" | "wasm";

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
}

export interface SeparationOptions {
  quality: QualityMode;
  /** Preferred backend; falls back to wasm if WebGPU fails. */
  backend: "auto" | Backend;
}
