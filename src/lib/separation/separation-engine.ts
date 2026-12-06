/**
 * Main-thread client for the separation worker. Cancelling terminates the worker outright,
 * which stops in-flight inference immediately and frees its memory; the next job starts a
 * fresh worker (the models then reload from the browser cache). A job separates every selected
 * instrument in one worker run and resolves with all their stems.
 */
import type { Backend, ProcessingProgress, SeparationOptions, StemSet } from "@/types/separation";
import { normaliseInstruments, type SeparationErrorCode, type WorkerRequest, type WorkerResponse } from "./worker-protocol";

export class SeparationError extends Error {
  /**
   * Stems the job finished before it failed or was cancelled (instruments run one after
   * another, so earlier ones may be complete). Empty when nothing finished.
   */
  partial: StemSet = {};
  /** Backend that produced `partial` (the most recent finished stem's). */
  partialBackend?: Backend;
  constructor(readonly code: SeparationErrorCode, message: string, readonly detail?: string) {
    super(message);
    this.name = "SeparationError";
  }
}

export interface SeparationResult {
  /** One stem per selected instrument, at the input's native rate and channel count. */
  stems: StemSet;
  backend: Backend;
  elapsedSec: number;
}

export class SeparationEngine {
  private worker: Worker | null = null;
  private jobId = 0;
  private reject: ((e: Error) => void) | null = null;
  /** Stems delivered so far by the running job, and the backend of the latest one. */
  private collected: { stems: StemSet; backend?: Backend } = { stems: {} };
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
    const instruments = normaliseInstruments(options.instruments);
    if (instruments.length === 0) {
      return Promise.reject(new SeparationError("unknown", "Choose at least one instrument to remove before processing."));
    }
    const worker = this.ensureWorker();
    const jobId = ++this.jobId;
    // Copy so the caller keeps its original buffers for playback.
    const copies = channels.map((c) => c.slice());
    const collected: { stems: StemSet; backend?: Backend } = { stems: {} };
    this.collected = collected;
    const fail = (e: SeparationError): SeparationError => {
      e.partial = { ...collected.stems };
      e.partialBackend = collected.backend;
      return e;
    };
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
        if ((m.type === "result" || m.type === "error") && m.gpuFailed) this.gpuFailed = true;
        if (m.type === "progress") onProgress(m.progress);
        else if (m.type === "stem") {
          collected.stems[m.inst] = m.channels;
          collected.backend = m.backend;
        } else if (m.type === "result") {
          done();
          resolve({ stems: { ...collected.stems, ...m.stems }, backend: m.backend, elapsedSec: m.elapsedSec });
        } else if (m.type === "error") {
          done();
          if (m.code === "out-of-memory" || m.code === "runtime-init") this.dispose(); // start clean next time
          reject(fail(new SeparationError(m.code, m.message, m.detail)));
        }
      };
      const onError = (ev: ErrorEvent) => {
        done();
        this.dispose();
        reject(fail(new SeparationError("unknown", "The processing engine stopped unexpectedly. That usually means the browser ran out of memory. Try a shorter song, or close other tabs.", ev.message)));
      };
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      const opts: SeparationOptions = { ...options, instruments, ...(this.gpuFailed ? { backend: "wasm" as const } : {}) };
      const req: WorkerRequest = { type: "separate", jobId, sampleRate, channels: copies, options: opts };
      worker.postMessage(req, copies.map((c) => c.buffer));
    });
  }

  cancel(): void {
    const r = this.reject;
    this.reject = null;
    this.dispose();
    if (!r) return;
    const e = new SeparationError("cancelled", "Processing was cancelled.");
    e.partial = { ...this.collected.stems };
    e.partialBackend = this.collected.backend;
    r(e);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
