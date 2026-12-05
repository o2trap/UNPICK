import type { Backend, ProcessingProgress, SeparationOptions } from "@/types/separation";

export type WorkerRequest = {
  type: "separate";
  jobId: number;
  sampleRate: number;
  /** Planar channels at the file's native rate (transferred). */
  channels: Float32Array[];
  options: SeparationOptions;
};

export type WorkerResponse =
  | { type: "progress"; jobId: number; progress: ProcessingProgress }
  | { type: "result"; jobId: number; drums: Float32Array[]; backend: Backend; elapsedSec: number; gpuFailed: boolean }
  | { type: "error"; jobId: number; code: SeparationErrorCode; message: string; detail?: string; gpuFailed: boolean };

export type SeparationErrorCode =
  | "model-load"
  | "runtime-init"
  | "out-of-memory"
  | "inference"
  | "cancelled"
  | "unknown";
