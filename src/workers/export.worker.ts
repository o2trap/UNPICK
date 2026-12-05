/// <reference lib="webworker" />
/** Renders and encodes the export off the main thread. */
import { render, type RenderMetronome, type RenderSettings, type RenderTrack } from "@/lib/audio/audio-reconstruction";
import { encodeMp3, encodeWav } from "@/lib/audio/audio-encoder";
import type { ExportFormat, Mp3Bitrate } from "@/types/audio";
import type { Instrument, StemSet } from "@/types/separation";

declare const self: DedicatedWorkerGlobalScope;

export type ExportRequest = {
  original: Float32Array[];
  /** Separated stems; only the instruments in `removed` are read. */
  stems: StemSet;
  /** Instruments removed from the mix ("result") or soloed ("removed"). */
  removed: Instrument[];
  sampleRate: number;
  settings: RenderSettings;
  track: RenderTrack;
  /** Mix a metronome click track into the export (null/absent = no clicks). */
  metronome?: RenderMetronome | null;
  format: ExportFormat;
  bitrate: Mp3Bitrate;
};
export type ExportResponse =
  | { type: "progress"; fraction: number; message: string }
  | { type: "done"; bytes: Uint8Array; mime: string; peakLimited: boolean; appliedGainDb: number }
  | { type: "error"; message: string };

self.onmessage = async (ev: MessageEvent<ExportRequest | { type: "ping" }>) => {
  if ("type" in ev.data && ev.data.type === "ping") {
    self.postMessage({ type: "pong" }); // module graph loaded (see warmWorkerChunks in lib/pwa.ts)
    return;
  }
  const r = ev.data as ExportRequest;
  const post = (m: ExportResponse, t: Transferable[] = []) => self.postMessage(m, t);
  try {
    post({ type: "progress", fraction: 0.02, message: "Rendering audio" });
    const { channels, report } = render(r.original, r.stems, r.removed, r.sampleRate, r.settings, r.track, r.metronome);
    post({ type: "progress", fraction: 0.2, message: "Encoding" });
    let bytes: Uint8Array;
    let mime: string;
    if (r.format === "mp3") {
      bytes = await encodeMp3(channels, r.sampleRate, r.bitrate, new URL("/encoders/mp3.wasm", self.location.origin).href, (f) =>
        post({ type: "progress", fraction: 0.2 + 0.78 * f, message: "Encoding MP3" }),
      );
      mime = "audio/mpeg";
    } else {
      bytes = encodeWav(channels, r.sampleRate, r.format === "wav24" ? 24 : 16, (f) =>
        post({ type: "progress", fraction: 0.2 + 0.78 * f, message: "Encoding WAV" }),
      );
      mime = "audio/wav";
    }
    post({ type: "done", bytes, mime, peakLimited: report.peakLimited, appliedGainDb: report.appliedGainDb }, [bytes.buffer]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    post({ type: "error", message: /memory|allocation/i.test(msg) ? "Not enough memory to export this file. Try MP3, or close other tabs." : `Export failed: ${msg}` });
  }
};
