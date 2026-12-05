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
    cacheStorage: typeof caches !== "undefined",
    webAudio: typeof AudioContext !== "undefined",
  };
}

/**
 * Rough peak memory for a job: PCM copies on both threads (original, model-rate copy,
 * normalised copy, outputs, playback buffers ≈ 10 copies of stereo float32) plus the
 * model and runtime (~0.8 GB with WASM; partly on the GPU with WebGPU).
 */
export function estimateJobMemoryBytes(durationSec: number, sampleRate: number): number {
  const stereo = durationSec * Math.max(sampleRate, 44100) * 2 * 4;
  return stereo * 10 + 800 * 1024 * 1024;
}

export type ResourceWarning = { level: "info" | "warn" | "block"; message: string } | null;

export function resourceWarning(durationSec: number, sampleRate: number, caps: DeviceCapabilities | null): ResourceWarning {
  const need = estimateJobMemoryBytes(durationSec, sampleRate);
  const needGb = need / 1024 ** 3;
  if (durationSec > 30 * 60) return { level: "block", message: `This track is ${Math.round(durationSec / 60)} minutes long. Tracks over 30 minutes need more memory than a browser tab can safely use — please trim it first.` };
  const mem = caps?.deviceMemoryGb; // browsers cap this value at 8
  if (mem && needGb > mem * 0.5) return { level: "warn", message: `This track needs roughly ${needGb.toFixed(1)} GB of memory to process and your device reports ${mem} GB. It may fail — close other tabs or use a shorter excerpt.` };
  if (durationSec > 12 * 60) return { level: "warn", message: `Long track (${Math.round(durationSec / 60)} min): processing will take a while and needs about ${needGb.toFixed(1)} GB of memory.` };
  if (caps?.mobile) return { level: "info", message: "Phones and tablets can process songs, but it is much slower than a desktop and may stop if you switch apps. Keep this tab open and the screen on." };
  return null;
}
