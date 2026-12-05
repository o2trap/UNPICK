/// <reference lib="webworker" />
/**
 * Separation worker: keeps all heavy work (resampling, STFT, ONNX inference, overlap-add)
 * off the main thread. Audio arrives as transferred ArrayBuffers and never leaves the device.
 */
import type * as Ort from "onnxruntime-web";
import { DEFAULT_MODEL, MAX_SHIFT_SEC, QUALITY_PRESETS } from "@/lib/separation/model-config";
import { loadModelBytes, ModelLoadError } from "@/lib/separation/model-loader";
import { countSegments, extractDrums } from "@/lib/separation/drum-extractor";
import { createSegmentRunner } from "@/lib/separation/onnx-segment";
import { resample } from "@/lib/dsp/resample";
import type { SeparationErrorCode, WorkerRequest, WorkerResponse } from "@/lib/separation/worker-protocol";
import type { Backend, ProcessingProgress } from "@/types/separation";

declare const self: DedicatedWorkerGlobalScope;

const ORT_BASE = "/ort/";
const model = DEFAULT_MODEL;

let ortPromise: Promise<typeof Ort> | null = null;
let modelBytes: Uint8Array | null = null;
let session: { s: Ort.InferenceSession; backend: Backend } | null = null;
/** Set when WebGPU inference failed on this device; later jobs go straight to the CPU. */
let gpuFailed = false;

function loadOrt(): Promise<typeof Ort> {
  // ONNX Runtime Web is served as a static file (copied from node_modules at build time) and
  // imported at runtime, so the bundler never has to process its WASM glue code.
  ortPromise ??= import(/* webpackIgnore: true */ /* turbopackIgnore: true */ `${ORT_BASE}ort.all.min.mjs`).then((ort: typeof Ort) => {
    ort.env.wasm.wasmPaths = new URL(ORT_BASE, self.location.origin).href;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    ort.env.logLevel = "error";
    return ort;
  }).catch((e: unknown) => {
    ortPromise = null; // allow a retry instead of caching the failure
    throw Object.assign(new Error("runtime-init"), { cause: e });
  });
  return ortPromise;
}

function post(msg: WorkerResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

async function webgpuUsable(): Promise<boolean> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    if (!gpu) return false;
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

async function getSession(ort: typeof Ort, preferred: "auto" | Backend): Promise<{ s: Ort.InferenceSession; backend: Backend }> {
  const wantGpu = preferred !== "wasm" && !gpuFailed && (await webgpuUsable());
  if (session && (session.backend === "webgpu") === wantGpu) return session;
  if (session) {
    await session.s.release().catch(() => {});
    session = null;
  }
  const order: Backend[] = wantGpu ? ["webgpu", "wasm"] : ["wasm"];
  let lastErr: unknown;
  for (const backend of order) {
    try {
      const s = await ort.InferenceSession.create(modelBytes!, {
        executionProviders: [backend],
        graphOptimizationLevel: "all",
      });
      session = { s, backend };
      return session;
    } catch (e) {
      lastErr = e;
      if (backend === "webgpu") gpuFailed = true; // don't retry the GPU on later jobs
    }
  }
  throw Object.assign(new Error("runtime-init"), { cause: lastErr });
}

function classify(e: unknown): { code: SeparationErrorCode; message: string; detail?: string } {
  const detail = e instanceof Error ? `${e.message}${e.cause ? ` (${String((e.cause as Error)?.message ?? e.cause)})` : ""}` : String(e);
  if (e instanceof ModelLoadError) return { code: "model-load", message: e.message, detail };
  const text = detail.toLowerCase();
  if (e instanceof RangeError || text.includes("out of memory") || text.includes("memory access out of bounds") || text.includes("allocation failed") || text.includes("bad_alloc"))
    return { code: "out-of-memory", message: "Your device ran out of memory while processing. Close other tabs, try a shorter song, or choose the Fast mode.", detail };
  if (e instanceof Error && e.message === "runtime-init")
    return { code: "runtime-init", message: "The AI engine could not start in this browser (it failed to load, or neither WebGPU nor WebAssembly is usable). Check your connection and try again, or use an up-to-date Chrome, Edge, Firefox or Safari.", detail };
  return { code: "inference", message: "Something went wrong while separating the drums. Please try again.", detail };
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  if (req.type !== "separate") return;
  const { jobId } = req;
  const t0 = performance.now();
  const progress = (p: ProcessingProgress) => post({ type: "progress", jobId, progress: p });
  // Work-unit weights: model download is real bytes, separation is real segments.
  const W = { prep: 0.03, model: 0.12, sep: 0.8, recon: 0.05 };
  try {
    progress({ stage: "preparing", fraction: 0, message: "Preparing audio" });
    const native = req.channels;
    const stereo = native.length >= 2 ? [native[0], native[1]] : [native[0], native[0]];
    const at44 = req.sampleRate === model.sampleRate ? stereo.map((c) => c.slice()) : resample(stereo, req.sampleRate, model.sampleRate);
    progress({ stage: "preparing", fraction: W.prep, message: "Preparing audio" });

    progress({ stage: "loading-model", fraction: W.prep, message: "Loading separation model" });
    const ort = await loadOrt();
    if (!modelBytes) {
      modelBytes = await loadModelBytes(model, (d) => {
        progress({
          stage: "loading-model",
          fraction: W.prep + W.model * (d.loaded / Math.max(1, d.total)),
          message: d.fromCache ? "Loading separation model from cache" : "Downloading separation model",
          download: d,
        });
      });
    }
    progress({ stage: "analysing", fraction: W.prep + W.model, message: "Starting AI engine" });
    let { s, backend } = await getSession(ort, req.options.backend);

    const preset = QUALITY_PRESETS[req.options.quality];
    const opts = {
      segmentLength: model.segmentLength,
      overlap: preset.overlap,
      shifts: preset.shifts,
      maxShift: Math.round(MAX_SHIFT_SEC * model.sampleRate),
    };
    const total = countSegments(at44[0].length, opts);
    const separate = (note = "") => {
      progress({ stage: "analysing", fraction: W.prep + W.model, message: `Analysing audio${note}`, segment: { done: 0, total }, backend });
      const sepStart = performance.now();
      return extractDrums(at44, createSegmentRunner(ort, s, model), {
        ...opts,
        onSegment: (done, tot) => {
          const elapsed = (performance.now() - sepStart) / 1000;
          progress({
            stage: "separating",
            fraction: W.prep + W.model + W.sep * (done / tot),
            message: `Separating drum stem · segment ${done} of ${tot}${note}`,
            etaSec: done >= 1 ? (elapsed / done) * (tot - done) : undefined,
            segment: { done, total: tot },
            backend,
          });
        },
      });
    };
    let drums44: Float32Array[];
    try {
      drums44 = await separate();
    } catch (e) {
      if (backend !== "webgpu" || classify(e).code === "out-of-memory") throw e;
      // GPU driver/runtime failure: retry the whole job on the CPU.
      gpuFailed = true;
      await s.release().catch(() => {});
      session = null;
      ({ s, backend } = await getSession(ort, "wasm"));
      drums44 = await separate(" · GPU failed, using CPU");
    }

    progress({ stage: "reconstructing", fraction: W.prep + W.model + W.sep, message: "Reconstructing drumless audio", backend });
    let drums = req.sampleRate === model.sampleRate ? drums44 : resample(drums44, model.sampleRate, req.sampleRate);
    const n = native[0].length;
    drums = drums.map((c) => (c.length === n ? c : fit(c, n)));
    if (native.length === 1) {
      const mono = new Float32Array(n);
      for (let i = 0; i < n; i++) mono[i] = 0.5 * (drums[0][i] + drums[1][i]);
      drums = [mono];
    } else if (native.length > 2) {
      // Rare multichannel files: the model processes the front L/R pair only.
      drums = native.map((_, c) => (c < 2 ? drums[c] : new Float32Array(n)));
    }
    progress({ stage: "finalising", fraction: 0.99, message: "Finalising output", backend });
    post({ type: "result", jobId, drums, backend, elapsedSec: (performance.now() - t0) / 1000, gpuFailed }, drums.map((d) => d.buffer));
  } catch (e) {
    post({ type: "error", jobId, ...classify(e), gpuFailed });
  }
};

function fit(c: Float32Array, n: number): Float32Array {
  const o = new Float32Array(n);
  o.set(c.subarray(0, Math.min(n, c.length)));
  return o;
}
