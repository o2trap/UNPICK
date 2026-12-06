"use client";
import { useState } from "react";
import { CheckCircle2, Download, Loader2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useStudio } from "@/components/studio/StudioProvider";
import { estimateSize, mp3OutputRate } from "@/lib/audio/audio-encoder";
import { formatBytes } from "@/lib/audio/audio-buffer-utils";
import { displayBpm } from "@/lib/audio/metronome";
import { sourceNoun } from "@/lib/audio/metronome-source";
import type { ExportFormat, Mp3Bitrate } from "@/types/audio";
import type { RenderTrack } from "@/lib/audio/audio-reconstruction";
import type { ExportRequest } from "@/workers/export.worker";
import { Switch } from "@/components/ui/switch";
import { exportFileSuffix, trackNames } from "@/lib/instrument-labels";

export function ExportPanel() {
  const s = useStudio();
  const [chosenTrack, setTrack] = useState<RenderTrack>("result");
  const [withClick, setWithClick] = useState(false);
  const { busy, result } = s.exporter.status;
  if (!s.audio) return null;

  const { info, pcm } = s.audio;
  const applied = s.applied;
  const hasResult = !!s.stem && applied.length > 0 && applied.every((i) => !!s.stem!.stems[i]);
  const track: RenderTrack = hasResult ? chosenTrack : "original";
  // A click at 0% volume would add nothing: don't name or describe the file as having one.
  const clickAvailable = !!s.grid && s.metronomeVolume > 0;
  const click = withClick && clickAvailable;
  const names = trackNames(applied);
  const TRACKS: { id: RenderTrack; label: string }[] = [
    { id: "result", label: hasResult ? names.processed : "Result (process first)" },
    { id: "removed", label: hasResult ? `${names.removed} (removed parts)` : "Removed parts (process first)" },
    { id: "original", label: names.original },
  ];
  const fmt = s.prefs.exportFormat;
  const outRate = fmt === "mp3" ? mp3OutputRate(info.sampleRate) : info.sampleRate;
  const size = estimateSize(fmt, info.durationSec, outRate, info.channelCount, s.prefs.mp3Bitrate);
  const fileName = `${info.baseName}-${exportFileSuffix(track, applied, click)}.${fmt === "mp3" ? "mp3" : "wav"}`;

  const doExport = () => {
    const req: ExportRequest = {
      original: pcm.channels,
      stems: s.stem?.stems ?? {},
      removed: track === "original" ? [] : [...applied],
      sampleRate: info.sampleRate,
      settings: s.render,
      track,
      metronome: click && s.grid ? { grid: s.grid, volume: s.metronomeVolume } : null,
      format: fmt,
      bitrate: s.prefs.mp3Bitrate,
    };
    s.exporter.start(req, fileName);
  };

  return (
    <Panel aria-labelledby="export-title">
      <PanelHeader id="export-title" title="Export" icon={<Download />} />
      <div className="flex flex-col gap-5 p-4 sm:p-5 lg:flex-row lg:items-end">
        <div className="grid flex-1 gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="exp-source">Track</Label>
            <Select value={track} onValueChange={(v) => setTrack(v as RenderTrack)}>
              <SelectTrigger id="exp-source" className="min-h-10 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TRACKS.map((x) => <SelectItem key={x.id} value={x.id} disabled={x.id !== "original" && !hasResult}>{x.label}</SelectItem>)}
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
          <div className="flex items-start justify-between gap-4 sm:col-span-3">
            <div>
              <Label htmlFor="exp-click" className={clickAvailable ? "text-sm text-foreground" : "text-sm text-foreground opacity-50"}>Include metronome</Label>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {s.grid
                  ? s.metronomeVolume > 0
                    ? `Mixes a click at ${displayBpm(s.grid).toFixed(1)} BPM${s.follow.source !== "mix" ? `, following the ${sourceNoun(s.follow.source)},` : s.grid.beats ? " (following the tempo drift)" : ""} into the file, at the metronome volume (${Math.round(s.metronomeVolume * 100)}%).`
                    : "The metronome volume is 0% — raise it in the player to include clicks."
                  : s.tempo.state === "analysing"
                    ? "Available once tempo detection finishes."
                    : "Needs a tempo — type or tap one in the player's metronome controls."}
              </p>
            </div>
            <Switch id="exp-click" className="mt-0.5" checked={click} disabled={!clickAvailable} onCheckedChange={setWithClick} />
          </div>
          <p className="font-mono text-xs text-muted-foreground tabular sm:col-span-3">
            {fileName} · ≈ {formatBytes(size)} · {(outRate / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} kHz
            {fmt === "mp3" && outRate < info.sampleRate && " (MP3 maximum)"}
            {fmt === "mp3" && outRate > info.sampleRate && " (resampled for MP3)"}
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
