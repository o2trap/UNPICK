"use client";
/**
 * Export job (render + encode in a worker). Lives in the StudioProvider so an export keeps
 * running — and still downloads — if the user navigates to another page meanwhile.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ExportRequest, ExportResponse } from "@/workers/export.worker";
import { formatBytes } from "@/lib/audio/audio-buffer-utils";
import type { StemSet } from "@/types/separation";
import { resolveSelection } from "@/lib/instrument-labels";

export interface ExportStatus {
  busy: { fraction: number; message: string } | null;
  result: { ok: boolean; message: string } | null;
}

export function useExport() {
  const worker = useRef<Worker | null>(null);
  const [status, setStatus] = useState<ExportStatus>({ busy: null, result: null });

  const abort = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    setStatus({ busy: null, result: null });
  }, []);

  useEffect(() => () => worker.current?.terminate(), []);

  const start = useCallback((req: ExportRequest, fileName: string) => {
    worker.current?.terminate();
    setStatus({ busy: { fraction: 0, message: "Starting export" }, result: null });
    const w = new Worker(new URL("../workers/export.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    const finish = (result: ExportStatus["result"]) => {
      w.terminate();
      if (worker.current === w) worker.current = null;
      setStatus({ busy: null, result });
    };
    w.onmessage = (ev: MessageEvent<ExportResponse>) => {
      if (worker.current !== w) return;
      const m = ev.data;
      if (m.type === "progress") setStatus({ busy: { fraction: m.fraction, message: m.message }, result: null });
      else if (m.type === "done") {
        const url = URL.createObjectURL(new Blob([m.bytes as Uint8Array<ArrayBuffer>], { type: m.mime }));
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        finish({ ok: true, message: `Saved ${fileName} (${formatBytes(m.bytes.byteLength)})${m.peakLimited ? " · level reduced to avoid clipping" : ""}` });
      } else finish({ ok: false, message: m.message });
    };
    w.onerror = () => finish({ ok: false, message: "Export failed — the browser may have run out of memory. Try MP3 or close other tabs." });
    w.postMessage(slimRequest(req)); // structured clone: the studio keeps its own copies
  }, []);

  return { status, start, abort };
}

/**
 * Only clone the stems the render will read (saves a full-length copy per unused instrument).
 * Uses the same overlap rule as render(): with "other" removed, guitar/piano are not read.
 */
function slimRequest(req: ExportRequest): ExportRequest {
  const stems: StemSet = {};
  if (req.track !== "original") for (const id of resolveSelection(req.removed)) if (req.stems[id]) stems[id] = req.stems[id];
  return { ...req, stems, metronome: req.metronome ?? null };
}
