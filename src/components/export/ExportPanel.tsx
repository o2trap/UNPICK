"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, Loader2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useStudio } from "@/components/studio/StudioProvider";
import { estimateSize, mp3OutputRate } from "@/lib/audio/audio-encoder";
import { formatBytes } from "@/lib/audio/audio-buffer-utils";
import type { ExportFormat, Mp3Bitrate } from "@/types/audio";
import type { RenderSource } from "@/lib/audio/audio-reconstruction";
import type { ExportRequest, ExportResponse } from "@/workers/export.worker";

const SOURCES: { id: RenderSource; label: string; suffix: string }[] = [
  { id: "drumless", label: "Drumless track", suffix: "drumless" },
  { id: "drums", label: "Isolated drum stem", suffix: "drums" },
];

export function ExportPanel() {
  const s = useStudio();
  const [source, setSource] = useState<RenderSource>("drumless");
  const [busy, setBusy] = useState<{ fraction: number; message: string } | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  if (!s.audio || !s.stem) return null;

  const { info, pcm } = s.audio;
  const fmt = s.prefs.exportFormat;
  const outRate = fmt === "mp3" ? mp3OutputRate(info.sampleRate) : info.sampleRate;
  const size = estimateSize(fmt, info.durationSec, outRate, info.channelCount, s.prefs.mp3Bitrate);
  const suffix = SOURCES.find((x) => x.id === source)!.suffix;
  const fileName = `${info.baseName}-${suffix}.${fmt === "mp3" ? "mp3" : "wav"}`;

  const doExport = () => {
    setResult(null);
    setBusy({ fraction: 0, message: "Starting export" });
    worker.current?.terminate();
    const w = new Worker(new URL("../../workers/export.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    w.onmessage = (ev: MessageEvent<ExportResponse>) => {
      const m = ev.data;
      if (m.type === "progress") setBusy({ fraction: m.fraction, message: m.message });
      else if (m.type === "done") {
        const url = URL.createObjectURL(new Blob([m.bytes as Uint8Array<ArrayBuffer>], { type: m.mime }));
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        setBusy(null);
        setResult({ ok: true, message: `Saved ${fileName} (${formatBytes(m.bytes.byteLength)})${m.peakLimited ? " · level reduced to avoid clipping" : ""}` });
        w.terminate();
        worker.current = null;
      } else {
        setBusy(null);
        setResult({ ok: false, message: m.message });
        w.terminate();
        worker.current = null;
      }
    };
    w.onerror = () => {
      setBusy(null);
      setResult({ ok: false, message: "Export failed — the browser may have run out of memory. Try MP3 or close other tabs." });
      w.terminate();
      worker.current = null;
    };
    const req: ExportRequest = {
      original: pcm.channels,
      drums: s.stem!.drums,
      sampleRate: info.sampleRate,
      settings: { ...s.render, source },
      format: fmt,
      bitrate: s.prefs.mp3Bitrate,
    };
    w.postMessage(req); // structured clone: the studio keeps its own copies
  };

  return (
    <Panel aria-labelledby="export-title">
      <PanelHeader id="export-title" title="Export" icon={<Download />} />
      <div className="flex flex-col gap-5 p-4 sm:p-5 lg:flex-row lg:items-end">
        <div className="grid flex-1 gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="exp-source">Track</Label>
            <Select value={source} onValueChange={(v) => setSource(v as RenderSource)}>
              <SelectTrigger id="exp-source" className="min-h-10 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SOURCES.map((x) => <SelectItem key={x.id} value={x.id}>{x.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="exp-format">Format</Label>
            <Select value={fmt} onValueChange={(v) => s.setPrefs({ exportFormat: v as ExportFormat })}>
              <SelectTrigger id="exp-format" className="min-h-10 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="wav16">WAV · 16-bit</SelectItem>
                <SelectItem value="wav24">WAV · 24-bit</SelectItem>
                <SelectItem value="mp3">MP3</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="exp-bitrate" className={fmt !== "mp3" ? "opacity-50" : undefined}>MP3 bitrate</Label>
            <Select value={String(s.prefs.mp3Bitrate)} onValueChange={(v) => s.setPrefs({ mp3Bitrate: Number(v) as Mp3Bitrate })} disabled={fmt !== "mp3"}>
              <SelectTrigger id="exp-bitrate" className="min-h-10 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[128, 192, 256, 320].map((b) => <SelectItem key={b} value={String(b)}>{b} kbps</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <p className="font-mono text-xs text-muted-foreground tabular sm:col-span-3">
            {fileName} · ≈ {formatBytes(size)} · {(outRate / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} kHz
            {fmt === "mp3" && outRate !== info.sampleRate && " (MP3 maximum)"}
            {fmt !== "mp3" && " (original rate)"}
          </p>
        </div>
        <div className="flex flex-col gap-2 lg:w-64">
          <Button onClick={doExport} disabled={!!busy} className="h-11 gap-2 rounded-xl bg-blue text-sm font-semibold text-white hover:bg-blue/85">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            {busy ? `${busy.message}… ${Math.round(busy.fraction * 100)}%` : "Download"}
          </Button>
          {busy && (
            <div className="h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(busy.fraction * 100)}>
              <div className="h-full bg-blue transition-[width] duration-200" style={{ width: `${busy.fraction * 100}%` }} />
            </div>
          )}
        </div>
      </div>
      {result && (
        <p role="status" className={`flex items-center gap-1.5 border-t border-border px-4 py-3 text-xs sm:px-5 ${result.ok ? "text-success" : "text-destructive"}`}>
          {result.ok ? <CheckCircle2 className="size-3.5" aria-hidden="true" /> : <AlertTriangle className="size-3.5" aria-hidden="true" />}
          {result.message}
        </p>
      )}
    </Panel>
  );
}
