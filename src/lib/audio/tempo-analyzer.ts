/**
 * Main-thread entry point for tempo detection. The PCM is mixed to mono and decimated to ~5.5 kHz
 * here (about 1/16 of a stereo 44.1/48 kHz file, so no full-size copy is ever made), then
 * detectTempoMono runs in its own module worker, which is terminated when the result arrives, on
 * error, or on abort.
 */
import type { BeatGrid } from "@/types/tempo";
import { downmixForTempo } from "./tempo";
import type { AnalysisRequest, AnalysisResponse } from "@/workers/analysis.worker";

function abortError(): Error {
  return typeof DOMException !== "undefined"
    ? new DOMException("Tempo analysis was cancelled.", "AbortError")
    : Object.assign(new Error("Tempo analysis was cancelled."), { name: "AbortError" });
}

/** Resolves with the detected grid, or null when the audio has no steady beat to detect. */
export function analyzeTempo(channels: Float32Array[], sampleRate: number, signal?: AbortSignal): Promise<BeatGrid | null> {
  return new Promise<BeatGrid | null>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const mono = downmixForTempo(channels, sampleRate);
    if (!mono) {
      resolve(null);
      return;
    }
    const worker = new Worker(new URL("../../workers/analysis.worker.ts", import.meta.url), { type: "module" });
    let settled = false;
    const finish = () => {
      settled = true;
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      finish();
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (ev: MessageEvent<AnalysisResponse>) => {
      if (settled) return;
      finish();
      const m = ev.data;
      if (m.type === "result") resolve(m.grid);
      else reject(new Error(m.message));
    };
    worker.onerror = (ev: ErrorEvent) => {
      if (settled) return;
      finish();
      reject(new Error(`Tempo analysis stopped unexpectedly${ev.message ? `: ${ev.message}` : "."}`));
    };
    // The decimated mix is a fresh buffer, so it is transferred rather than cloned.
    const req: AnalysisRequest = { type: "tempo", samples: mono.samples, sampleRate: mono.sampleRate };
    worker.postMessage(req, [mono.samples.buffer]);
  });
}
