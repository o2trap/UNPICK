"use client";
import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Led } from "@/components/ui/led";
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
import { Progress } from "@/components/ui/progress";
import { exportFileSuffix, trackNames } from "@/lib/instrument-labels";

export function ExportPanel({ className }: { className?: string }) {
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
    <Panel aria-labelledby="export-title" className={className}>
      <PanelHeader id="export-title" index="05" title="Export" />
      <div className="space-y-4 p-4 md:p-5">
        <div className="space-y-1.5">
          <Label htmlFor="exp-source" className="engraved text-[11px] leading-[14px] text-muted-foreground">Track</Label>
          <Select value={track} onValueChange={(v) => setTrack(v as RenderTrack)}>
            <SelectTrigger id="exp-source" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              {TRACKS.map((x) => <SelectItem key={x.id} value={x.id} disabled={x.id !== "original" && !hasResult}>{x.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="exp-format" className="engraved text-[11px] leading-[14px] text-muted-foreground">Format</Label>
            <Select value={fmt} onValueChange={(v) => s.setPrefs({ exportFormat: v as ExportFormat })}>
              <SelectTrigger id="exp-format" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="wav16">WAV · 16-bit</SelectItem>
                <SelectItem value="wav24">WAV · 24-bit</SelectItem>
                <SelectItem value="mp3">MP3</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="exp-bitrate" className="engraved text-[11px] leading-[14px] text-muted-foreground">MP3 bitrate</Label>
            <Select value={String(s.prefs.mp3Bitrate)} onValueChange={(v) => s.setPrefs({ mp3Bitrate: Number(v) as Mp3Bitrate })} disabled={fmt !== "mp3"}>
              <SelectTrigger id="exp-bitrate" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[128, 192, 256, 320].map((b) => <SelectItem key={b} value={String(b)}>{b} kbps</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
          <div className="min-w-0">
            <Label htmlFor="exp-click" className={clickAvailable ? "text-[13px] text-foreground" : "text-[13px] text-muted-foreground"}>Include metronome</Label>
            <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
              {s.grid
                ? s.metronomeVolume > 0
                  ? `Adds a click at ${displayBpm(s.grid).toFixed(1)} BPM${s.follow.source !== "mix" ? `, following the ${sourceNoun(s.follow.source)},` : s.grid.beats ? ", following the tempo drift," : ""} at the click volume (${Math.round(s.metronomeVolume * 100)}%).`
                  : "The click volume is at 0%. Turn it up under Tempo to include it."
                : s.tempo.state === "analysing"
                  ? "Available once the tempo is found."
                  : "Needs a tempo first. Type or tap one under Tempo."}
            </p>
          </div>
          <div className="flex min-h-11 items-center">
            <Switch id="exp-click" checked={click} disabled={!clickAvailable} onCheckedChange={setWithClick} />
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="engraved block text-muted-foreground" aria-hidden="true">File</span>
          <div className="rounded-md bg-well px-3 py-2.5 shadow-well">
            <p className="readout text-[13px] leading-5 break-all text-foreground">{fileName}</p>
            <p className="readout text-[12px] leading-4 text-muted-foreground">
              about {formatBytes(size)} · {(outRate / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} kHz
              {fmt === "mp3" && outRate < info.sampleRate && " (MP3 maximum)"}
              {fmt === "mp3" && outRate > info.sampleRate && " (resampled for MP3)"}
              {fmt !== "mp3" && " (original rate)"}
            </p>
          </div>
        </div>
        <div className="space-y-2">
          <Button variant="light" size="lg" onClick={doExport} disabled={!!busy} className="w-full font-semibold">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
            {busy ? `${busy.message}… ${Math.round(busy.fraction * 100)}%` : "Download"}
          </Button>
          {busy && <Progress value={Math.round(busy.fraction * 100)} aria-label="Export progress" />}
        </div>
        {result && (
          <p role="status" className={`flex items-center gap-2 text-[13px] ${result.ok ? "text-ok" : "text-destructive"}`}>
            <Led tone={result.ok ? "ok" : "destructive"} />
            {result.message}
          </p>
        )}
      </div>
    </Panel>
  );
}
