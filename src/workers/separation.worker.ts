/// <reference lib="webworker" />
/**
 * Separation worker: keeps all heavy work (resampling, STFT, ONNX inference, overlap-add)
 * off the main thread. Audio arrives as transferred ArrayBuffers and never leaves the device.
 *
 * A job separates one or more instruments, strictly one model after another: the audio is
 * resampled to 44.1 kHz once, then for every model run (planModelRuns) its model is loaded
 * (verified, cached), run over the whole song, and released before the next one, so peak memory
 * stays at about one model. Drums, bass, vocals and other each have a fine-tuned specialist;
 * guitar and piano come from ONE run of the 6-source model, which yields both stems (both are
 * delivered, so the other one is ready if it is selected later).
 *
 * iPhone/iPad Safari kills the whole tab when it goes over its memory limit (~1.5–2 GB), so on
 * iOS the worker takes the leanest path: the CPU-only ONNX Runtime bundle (the WebGPU/JSEP one
 * makes WebKit's optimising compiler use several GB on its own), one thread, no memory arena, and
 * the model bytes are dropped as soon as the session holds them.
 */
import type * as Ort from "onnxruntime-web";
import { MAX_SHIFT_SEC, planModelRuns, QUALITY_PRESETS, STEM_MODELS, type StemModelConfig } from "@/lib/separation/model-config";
import { loadModelBytes, ModelLoadError } from "@/lib/separation/model-loader";
import { isModelCached } from "@/lib/storage/model-cache";
import { countSegments, extractStems } from "@/lib/separation/drum-extractor";
import { createSegmentRunner } from "@/lib/separation/onnx-segment";
import { resample } from "@/lib/dsp/resample";
import {
  formatMb,
  JobProgress,
  modelNoun,
  normaliseInstruments,
  stemNoun,
  type SeparationErrorCode,
  type WorkerRequest,
  type WorkerResponse,
} from "@/lib/separation/worker-protocol";
import type { Backend, Instrument, ProcessingProgress } from "@/types/separation";

declare const self: DedicatedWorkerGlobalScope;

const ORT_BASE = "/ort/";

/** iPhone, iPod or iPad (iPadOS reports itself as a Mac, but with a touch screen). */
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && (navigator.maxTouchPoints ?? 0) > 1);

/**
 * Which ONNX Runtime build is loaded: "all" (WebGPU + CPU) or "wasm" (CPU only, far smaller to
 * compile). A worker loads one of them, once.
 */
type OrtBundle = "all" | "wasm";
let ortLoad: { bundle: OrtBundle; promise: Promise<typeof Ort> } | null = null;
/**
 * The one resident model: its bytes (kept to rebuild the session on a GPU→CPU fallback; dropped
 * on iOS once a session exists, and re-read from Cache Storage if another session is needed) and
 * its session. Kept after a job so re-running the same model starts instantly; replaced (and
 * released first) when another model is needed.
 */
let resident: { model: StemModelConfig; bytes: Uint8Array | null; session: { s: Ort.InferenceSession; backend: Backend } | null } | null = null;
/** Set when WebGPU inference failed on this device; later jobs go straight to the CPU. */
let gpuFailed = false;

function loadOrt(wanted: OrtBundle): Promise<{ ort: typeof Ort; bundle: OrtBundle }> {
  // ONNX Runtime Web is served as a static file (copied from node_modules at build time) and
  // imported at runtime, so the bundler never has to process its WASM glue code. Once a bundle
  // is loaded it stays: a later job that would prefer the other one uses the loaded one (the
  // CPU-only bundle then simply runs on the CPU).
  if (!ortLoad) {
    const bundle = wanted;
    const file = bundle === "all" ? "ort.all.min.mjs" : "ort.wasm.min.mjs";
    const promise = import(/* webpackIgnore: true */ /* turbopackIgnore: true */ `${ORT_BASE}${file}`).then((ort: typeof Ort) => {
      ort.env.wasm.wasmPaths = new URL(ORT_BASE, self.location.origin).href;
      // One thread on iOS: every pthread worker costs memory there, and the tab limit is tight.
      ort.env.wasm.numThreads = !IOS && self.crossOriginIsolated ? Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
      ort.env.logLevel = "error";
      return ort;
    }).catch((e: unknown) => {
      ortLoad = null; // allow a retry instead of caching the failure
      throw Object.assign(new Error("runtime-init"), { cause: e });
    });
    ortLoad = { bundle, promise };
  }
  const { bundle, promise } = ortLoad;
  return promise.then((ort) => ({ ort, bundle }));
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

async function releaseSession(): Promise<void> {
  const s = resident?.session;
  if (!s) return;
  resident!.session = null;
  await s.s.release().catch(() => {});
}

/** Releases the resident session and drops its model bytes. */
async function dropResident(): Promise<void> {
  await releaseSession();
  resident = null;
}

/** Whether this job should try WebGPU at all (never on iOS: its Safari has none, and the WASM path is leaner). */
async function wantsGpu(preferred: "auto" | Backend): Promise<boolean> {
  return !IOS && preferred !== "wasm" && !gpuFailed && (await webgpuUsable());
}

async function getSession(ort: typeof Ort, wantGpu: boolean): Promise<{ s: Ort.InferenceSession; backend: Backend }> {
  const r = resident!;
  if (r.session && (r.session.backend === "webgpu") === wantGpu) return r.session;
  await releaseSession();
  // The bytes were dropped after the previous session (iOS): read them back from Cache Storage.
  let bytes: Uint8Array | null = r.bytes ?? (await loadModelBytes(r.model, () => {}));
  const order: Backend[] = wantGpu ? ["webgpu", "wasm"] : ["wasm"];
  let lastErr: unknown;
  try {
    for (const backend of order) {
      try {
        const s = await ort.InferenceSession.create(bytes, {
          executionProviders: [backend],
          // Low-memory exports must run unoptimised: the optimiser would undo their node order
          // and up-cast the fp16 weights (see ModelConfig.lowMemoryGraph).
          graphOptimizationLevel: r.model.lowMemoryGraph ? "disabled" : "all",
          // No arena: freed activations go back to the WASM heap instead of a growing pool.
          enableCpuMemArena: false,
        });
        r.session = { s, backend };
        // The session has its own copy of the weights; on iOS don't keep a second one around.
        r.bytes = IOS ? null : bytes;
        return r.session;
      } catch (e) {
        lastErr = e;
        if (backend === "webgpu") gpuFailed = true; // don't retry the GPU on later jobs
      }
    }
  } finally {
    bytes = null;
  }
  throw Object.assign(new Error("runtime-init"), { cause: lastErr });
}

function classify(e: unknown, stems?: readonly Instrument[]): { code: SeparationErrorCode; message: string; detail?: string } {
  const inst = stems?.[0];
  const detail = e instanceof Error ? `${e.message}${e.cause ? ` (${String((e.cause as Error)?.message ?? e.cause)})` : ""}` : String(e);
  if (e instanceof ModelLoadError) return { code: "model-load", message: inst ? `${e.message} (${STEM_MODELS[inst].label} model)` : e.message, detail };
  const text = detail.toLowerCase();
  if (e instanceof RangeError || text.includes("out of memory") || text.includes("memory access out of bounds") || text.includes("allocation failed") || text.includes("bad_alloc"))
    return { code: "out-of-memory", message: "Your device ran out of memory while processing. Close other tabs, try a shorter song, choose the Fast mode, or remove fewer instruments at once.", detail };
  if (e instanceof Error && e.message === "runtime-init")
    return { code: "runtime-init", message: "The separation engine couldn't start in this browser. It failed to load, or this browser can't run WebGPU or WebAssembly. Check your connection and try again, or use a recent Chrome, Edge, Firefox or Safari.", detail };
  return { code: "inference", message: `Something went wrong while separating the ${stems?.length ? stemNoun(stems) : "audio"}. Try again.`, detail };
}

/**
 * Stereo input at the model rate. When the rate already matches, the native buffers are used
 * as they are (extractStem never mutates its input), so there is no extra full-length copy; when
 * it doesn't, only the resampled copy outlives this function.
 */
function toModelRate(native: Float32Array[], nativeRate: number, modelRate: number): Float32Array[] {
  const stereo = native.length >= 2 ? [native[0], native[1]] : [native[0], native[0]];
  return nativeRate === modelRate ? stereo : resample(stereo, nativeRate, modelRate);
}

function fit(c: Float32Array, n: number): Float32Array {
  const o = new Float32Array(n);
  o.set(c.subarray(0, Math.min(n, c.length)));
  return o;
}

/** 44.1 kHz stereo stem → native rate, exact length, native channel layout. */
function toNative(stem44: Float32Array[], modelRate: number, nativeRate: number, n: number, nativeChannels: number): Float32Array[] {
  let stem = nativeRate === modelRate ? stem44 : resample(stem44, modelRate, nativeRate);
  stem = stem.map((c) => (c.length === n ? c : fit(c, n)));
  if (nativeChannels === 1) {
    const mono = new Float32Array(n);
    for (let i = 0; i < n; i++) mono[i] = 0.5 * (stem[0][i] + stem[1][i]);
    return [mono];
  }
  if (nativeChannels > 2) {
    // Rare multichannel files: the model processes the front L/R pair only.
    return Array.from({ length: nativeChannels }, (_, c) => (c < 2 ? stem[c] : new Float32Array(n)));
  }
  return stem;
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  if (req.type === "ping") {
    self.postMessage({ type: "pong" }); // module graph loaded (see warmWorkerChunks in lib/pwa.ts)
    return;
  }
  if (req.type !== "separate") return;
  const { jobId } = req;
  const t0 = performance.now();
  const progress = (p: ProcessingProgress) => post({ type: "progress", jobId, progress: p });
  let currentStems: readonly Instrument[] | undefined;
  try {
    const instruments = normaliseInstruments(req.options.instruments);
    if (instruments.length === 0) throw new Error("No instruments were selected for removal.");
    // One run per model: guitar + piano share one run of the 6-source model.
    const runs = planModelRuns(instruments);
    const models: StemModelConfig[] = runs.map((r) => r.model);
    const modelRate = models[0].sampleRate;
    if (models.some((m) => m.sampleRate !== modelRate || m.segmentLength !== models[0].segmentLength))
      throw new Error("Selected models disagree on sample rate or segment length.");

    // --- Preparation (once for the whole job) --------------------------------------------
    progress({ stage: "preparing", fraction: 0, message: "Preparing audio" });
    const nativeChannels = req.channels.length;
    const n = req.channels[0].length;
    const at44 = toModelRate(req.channels, req.sampleRate, modelRate);
    req.channels = []; // drop our reference to the native copy (at44 may still alias it)

    const preset = QUALITY_PRESETS[req.options.quality];
    const opts = {
      segmentLength: models[0].segmentLength,
      overlap: preset.overlap,
      shifts: preset.shifts,
      maxShift: Math.round(MAX_SHIFT_SEC * modelRate),
    };
    const segs = countSegments(at44[0].length, opts);
    const cached = await Promise.all(models.map((m) => (resident?.model.id === m.id ? Promise.resolve(true) : isModelCached(m))));
    // Only the first run can find its model resident: the loop drops it before loading another.
    const job = new JobProgress(
      models.map((m, k) => ({ id: m.id, segments: segs, downloadBytes: cached[k] ? 0 : m.totalBytes, resident: k === 0 && resident?.model.id === m.id })),
    );
    progress({ stage: "preparing", fraction: job.prep(1), message: "Preparing audio" });

    progress({ stage: "loading-model", fraction: job.fraction(), message: "Starting the separation engine" });
    // The CPU-only bundle whenever WebGPU won't be used (always on iOS).
    const gpuWanted = await wantsGpu(req.options.backend);
    const { ort, bundle } = await loadOrt(gpuWanted ? "all" : "wasm");

    let lastBackend: Backend = "wasm";
    const count = runs.length;
    const of = (k: number) => (count > 1 ? ` (${k + 1} of ${count} models)` : "");

    for (let k = 0; k < count; k++) {
      const run = runs[k];
      const model = run.model;
      const stems = run.stems;
      currentStems = stems;
      const what = stemNoun(stems);
      const instrument = { id: run.requested[0], index: k + 1, count };

      // --- Model: reuse if resident, else drop the previous one first (peak ≈ one model) ---
      const loadStart = performance.now();
      let loadedHere = false;
      let downloadSec = 0;
      if (resident?.model.id !== model.id) {
        loadedHere = true;
        await dropResident();
        const dlStart = performance.now();
        let downloaded = false;
        const bytes = await loadModelBytes(model, (d) => {
          if (!d.fromCache) downloaded = true;
          progress({
            stage: "loading-model",
            fraction: job.load(k, d.loaded, d.total),
            message: d.fromCache
              ? `Loading ${modelNoun(stems)} model from cache${of(k)}`
              : `Downloading ${modelNoun(stems)} model · ${formatMb(d.loaded)} / ${formatMb(d.total)} MB${of(k)}`,
            download: d,
            etaSec: job.eta(k),
            instrument,
          });
        });
        if (downloaded) {
          downloadSec = (performance.now() - dlStart) / 1000;
          job.recordDownload(bytes.byteLength, downloadSec);
        }
        resident = { model, bytes, session: null };
      }
      progress({ stage: "analysing", fraction: job.fraction(), message: `Starting the separation engine for ${what}${of(k)}`, etaSec: job.eta(k), instrument });
      const hadSession = !!resident?.session;
      let { s, backend } = await getSession(ort, bundle === "all" && (await wantsGpu(req.options.backend)));
      // Overhead of getting a model ready (cache read + session creation, download time excluded),
      // used to estimate the models still to come.
      if (loadedHere || !hadSession) job.recordOverhead(Math.max(0, (performance.now() - loadStart) / 1000 - downloadSec));
      job.ready(k);

      const separate = (pass: { base: number }, note = "") => {
        progress({ stage: "analysing", fraction: job.fraction(), message: `Analysing audio for ${what}${note}${of(k)}`, segment: { done: 0, total: segs }, backend, etaSec: job.eta(k), instrument });
        let lastT = performance.now();
        return extractStems(at44, createSegmentRunner(ort, s, model), model.outputs.length, {
          ...opts,
          onSegment: (done, tot) => {
            const now = performance.now();
            const fraction = job.segment(k, done, pass, (now - lastT) / 1000);
            lastT = now;
            progress({
              stage: "separating",
              fraction,
              message: `Separating ${what} · segment ${done} of ${tot}${note}${of(k)}`,
              etaSec: job.eta(k),
              segment: { done, total: tot },
              backend,
              instrument,
            });
          },
        });
      };

      let stems44: Float32Array[][];
      try {
        stems44 = await separate({ base: 0 });
      } catch (e) {
        if (backend !== "webgpu" || classify(e).code === "out-of-memory") throw e;
        // GPU driver/runtime failure: redo this run on the CPU (later ones use it too).
        gpuFailed = true;
        await releaseSession();
        ({ s, backend } = await getSession(ort, false));
        stems44 = await separate(job.retry(k), " · GPU failed, using CPU");
      }
      lastBackend = backend;
      // Hand every finished stem over right away (transferred), also the ones that came for
      // free (piano with guitar): if a later run fails or the job is cancelled, the main thread
      // keeps them and a retry only runs what is still missing. One at a time, so the 44.1 kHz
      // copy of each is released before the next is converted.
      for (let j = 0; j < model.outputs.length; j++) {
        const channels = toNative(stems44[j], modelRate, req.sampleRate, n, nativeChannels);
        stems44[j] = [];
        const transfer = [...new Set(channels.map((c) => c.buffer as ArrayBuffer))];
        post({ type: "stem", jobId, inst: model.outputs[j].stem, channels, backend }, transfer);
      }

      // Free this model before loading the next one; the last one stays resident for re-runs.
      if (k < count - 1) await dropResident();
    }

    currentStems = undefined;
    progress({ stage: "reconstructing", fraction: job.reconstructing(), message: instruments.length > 1 ? "Reconstructing audio without the selected instruments" : `Reconstructing audio without ${stemNoun(instruments)}`, backend: lastBackend });
    progress({ stage: "finalising", fraction: Math.max(0.99, job.fraction()), message: "Finalising output", backend: lastBackend });
    // Every stem was already delivered by its "stem" message.
    post({ type: "result", jobId, stems: {}, backend: lastBackend, elapsedSec: (performance.now() - t0) / 1000, gpuFailed });
  } catch (e) {
    const err = classify(e, currentStems);
    // Free memory after an out-of-memory failure (the engine also restarts the worker).
    if (err.code === "out-of-memory") await dropResident().catch(() => {});
    post({ type: "error", jobId, ...err, gpuFailed });
  }
};
