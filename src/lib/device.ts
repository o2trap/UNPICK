/** Realistic, feature-detected capability report used for compatibility messaging. */
export interface DeviceCapabilities {
  webgpu: boolean;
  webgpuAdapter: string | null;
  wasmSimd: boolean;
  wasmThreads: boolean;
  crossOriginIsolated: boolean;
  cores: number;
  deviceMemoryGb: number | null;
  mobile: boolean;
  /** iPhone/iPad: Safari closes the tab outright above its per-tab memory limit (~1.5–2 GB). */
  ios?: boolean;
  cacheStorage: boolean;
  webAudio: boolean;
}

export async function detectCapabilities(): Promise<DeviceCapabilities> {
  const nav = navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string } } | null> }; deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  let webgpu = false;
  let webgpuAdapter: string | null = null;
  try {
    const a = nav.gpu ? await nav.gpu.requestAdapter() : null;
    if (a) {
      webgpu = true;
      webgpuAdapter = [a.info?.vendor, a.info?.architecture].filter(Boolean).join(" ") || "available";
    }
  } catch {
    /* no WebGPU */
  }
  const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  return {
    webgpu,
    webgpuAdapter,
    wasmSimd: simd,
    wasmThreads: typeof SharedArrayBuffer !== "undefined" && self.crossOriginIsolated,
    crossOriginIsolated: self.crossOriginIsolated,
    cores: navigator.hardwareConcurrency || 1,
    deviceMemoryGb: nav.deviceMemory ?? null,
    mobile: nav.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent),
    ios: /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1),
    cacheStorage: typeof caches !== "undefined",
    webAudio: typeof AudioContext !== "undefined",
  };
}

/**
 * What a job runs: `stems` separated stems held at the end (including free companions such as
 * piano with guitar), `models` model runs (one after another), and the most stems one run yields
 * at once (`outputsPerRun`, 2 for the guitar + piano model). A plain number means that many
 * single-stem models. `instruments` (default `stems`) is how many the user asked for, for messages.
 */
export type JobShape = number | { stems: number; models: number; outputsPerRun?: number; instruments?: number };

function shape(work: JobShape): { instruments: number; stems: number; models: number; outputsPerRun: number } {
  if (typeof work === "number") {
    const k = Math.max(1, Math.round(work));
    return { instruments: k, stems: k, models: k, outputsPerRun: 1 };
  }
  return {
    instruments: Math.max(1, Math.round(work.instruments ?? work.stems)),
    stems: Math.max(1, Math.round(work.stems)),
    models: Math.max(1, Math.round(work.models)),
    outputsPerRun: Math.max(1, Math.round(work.outputsPerRun ?? 1)),
  };
}

/**
 * Rough peak memory for a job: PCM copies on both threads (original, model-rate copy,
 * normalised copy, overlap-add buffers, playback buffers ≈ 10 copies of stereo float32) plus one
 * model and its runtime (~0.8 GB with WASM; partly on the GPU with WebGPU — models run one at a
 * time, so this does not grow with the number of models). Every separated stem is then held
 * at the native rate and channel count until the job ends, and again as a playback buffer on the
 * main thread, so each stem beyond the first adds two native-length copies. A model that yields
 * several stems in one run overlap-adds all of them at once: each extra output adds a 44.1 kHz
 * stereo accumulator and (with shifts) its scratch pair.
 */
export function estimateJobMemoryBytes(durationSec: number, sampleRate: number, work: JobShape = 1, channels = 2): number {
  const { stems, outputsPerRun } = shape(work);
  const stereo = durationSec * Math.max(sampleRate, 44100) * 2 * 4;
  const stem = durationSec * sampleRate * Math.max(1, channels) * 4;
  return stereo * 10 + (outputsPerRun - 1) * stereo * 2 + (stems - 1) * stem * 2 + 800 * 1024 * 1024;
}

export type ResourceWarning = { level: "info" | "warn" | "block"; message: string } | null;

export function resourceWarning(durationSec: number, sampleRate: number, caps: DeviceCapabilities | null, work: JobShape = 1, channels = 2): ResourceWarning {
  const need = estimateJobMemoryBytes(durationSec, sampleRate, work, channels);
  const { models, instruments } = shape(work);
  const needGb = need / 1024 ** 3;
  if (durationSec > 30 * 60) return { level: "block", message: `This track is ${Math.round(durationSec / 60)} minutes long. Tracks over 30 minutes need more memory than a browser tab can safely use — please trim it first.` };
  if (caps?.ios) {
    // Safari on iPhone/iPad has a hard per-tab memory limit and gives no warning before it
    // reloads the page ("A problem repeatedly occurred"). The models run one at a time, so the
    // model count adds time, and a little memory for each finished stem.
    const min = Math.round(durationSec / 60);
    const what = instruments > 1 ? `removing ${instruments} instruments (${models} model${models > 1 ? "s, one after another" : ""})` : "this separation";
    if (durationSec > 12 * 60) return { level: "block", message: `This track is ${min} minutes long. On iPhone and iPad, tracks over 12 minutes need more memory than Safari allows a tab — please trim it first, or use a computer.` };
    if (durationSec > 6 * 60) return { level: "warn", message: `This track is ${min} minutes long. On iPhone and iPad, ${what} may run out of memory, and Safari would then reload the page. Close other tabs and apps, or trim the track to under 6 minutes.` };
  }
  const mem = caps?.deviceMemoryGb; // browsers cap this value at 8
  if (mem && needGb > mem * 0.5) return { level: "warn", message: `This track needs roughly ${needGb.toFixed(1)} GB of memory to process and your device reports ${mem} GB. It may fail — close other tabs or use a shorter excerpt.` };
  if (durationSec > 12 * 60) return { level: "warn", message: `Long track (${Math.round(durationSec / 60)} min): processing will take a while${models > 1 ? ` (${models} models run one after another)` : ""} and needs about ${needGb.toFixed(1)} GB of memory.` };
  if (caps?.mobile) return { level: "info", message: `Phones and tablets can process songs, but it is much slower than a desktop and may stop if you switch apps.${models > 1 ? ` This runs ${models} models one after another, so it takes about ${models}× as long.` : ""} Keep this tab open and the screen on.` };
  return null;
}
