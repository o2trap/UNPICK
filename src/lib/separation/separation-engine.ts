/**
 * Main-thread client for the separation worker. Cancelling terminates the worker outright,
 * which stops in-flight inference immediately and frees its memory; the next job starts a
 * fresh worker (the model then reloads from the browser cache).
 */
import type { Backend, ProcessingProgress, SeparationOptions } from "@/types/separation";
import type { SeparationErrorCode, WorkerRequest, WorkerResponse } from "./worker-protocol";

export class SeparationError extends Error {
  constructor(readonly code: SeparationErrorCode, message: string, readonly detail?: string) {
    super(message);
    this.name = "SeparationError";
  }
}

export interface SeparationResult {
  drums: Float32Array[];
  backend: Backend;
  elapsedSec: number;
}

export class SeparationEngine {
  private worker: Worker | null = null;
  private jobId = 0;
  private reject: ((e: Error) => void) | null = null;
  /** Survives worker restarts: once WebGPU failed on this device, later jobs use the CPU. */
  private gpuFailed = false;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL("../../workers/separation.worker.ts", import.meta.url), { type: "module" });
    }
    return this.worker;
  }

  separate(
    channels: Float32Array[],
    sampleRate: number,
    options: SeparationOptions,
    onProgress: (p: ProcessingProgress) => void,
  ): Promise<SeparationResult> {
    if (this.reject) throw new Error("A separation job is already running");
    const worker = this.ensureWorker();
    const jobId = ++this.jobId;
    // Copy so the caller keeps its original buffers for playback.
    const copies = channels.map((c) => c.slice());
    return new Promise<SeparationResult>((resolve, reject) => {
      this.reject = reject;
      const done = () => {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        this.reject = null;
      };
      const onMessage = (ev: MessageEvent<WorkerResponse>) => {
        const m = ev.data;
        if (m.jobId !== jobId) return;
        if (m.type !== "progress" && m.gpuFailed) this.gpuFailed = true;
        if (m.type === "progress") onProgress(m.progress);
        else if (m.type === "result") {
          done();
          resolve({ drums: m.drums, backend: m.backend, elapsedSec: m.elapsedSec });
        } else if (m.type === "error") {
          done();
          if (m.code === "out-of-memory" || m.code === "runtime-init") this.dispose(); // start clean next time
          reject(new SeparationError(m.code, m.message, m.detail));
        }
      };
      const onError = (ev: ErrorEvent) => {
        done();
        this.dispose();
        reject(new SeparationError("unknown", "The processing engine stopped unexpectedly. This often means the browser ran out of memory — try a shorter song or close other tabs.", ev.message));
      };
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      const opts: SeparationOptions = this.gpuFailed ? { ...options, backend: "wasm" } : options;
      const req: WorkerRequest = { type: "separate", jobId, sampleRate, channels: copies, options: opts };
      worker.postMessage(req, copies.map((c) => c.buffer));
    });
  }

  cancel(): void {
    const r = this.reject;
    this.reject = null;
    this.dispose();
    r?.(new SeparationError("cancelled", "Processing was cancelled."));
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
