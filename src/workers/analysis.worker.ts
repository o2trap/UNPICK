/// <reference lib="webworker" />
/** Tempo / beat analysis off the main thread. Audio arrives as a transferred buffer; nothing leaves the device. */
import { detectTempoMono } from "@/lib/audio/tempo";
import type { BeatGrid } from "@/types/tempo";

declare const self: DedicatedWorkerGlobalScope;

/** `samples`: the ~5.5 kHz mono mix from downmixForTempo (much smaller than the decoded PCM). */
export type AnalysisRequest = { type: "tempo"; samples: Float32Array; sampleRate: number } | { type: "ping" };
/** `grid` is null when the audio has no steady beat to detect. */
export type AnalysisResponse = { type: "result"; grid: BeatGrid | null; elapsedMs: number } | { type: "error"; message: string };

self.onmessage = (ev: MessageEvent<AnalysisRequest>) => {
  if (ev.data.type === "ping") {
    self.postMessage({ type: "pong" }); // module graph loaded (see warmWorkerChunks in lib/pwa.ts)
    return;
  }
  const { samples, sampleRate } = ev.data;
  try {
    const t0 = performance.now();
    const grid = detectTempoMono(samples, sampleRate);
    const res: AnalysisResponse = { type: "result", grid, elapsedMs: performance.now() - t0 };
    self.postMessage(res);
  } catch (e) {
    const res: AnalysisResponse = { type: "error", message: `Tempo analysis failed: ${e instanceof Error ? e.message : String(e)}` };
    self.postMessage(res);
  }
};
