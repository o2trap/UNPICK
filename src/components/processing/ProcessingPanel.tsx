"use client";
import { AlertTriangle, Info, Music2, Sparkles, Square, Trash2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { stemInstruments, useStudio } from "@/components/studio/StudioProvider";
import { InstrumentPicker } from "./InstrumentPicker";
import { INSTRUMENTS, type Instrument } from "@/types/separation";
import { downloadBytesFor, planModelRuns, producedStems, STEM_MODELS } from "@/lib/separation/model-config";
import { formatDownloadSize, removeButtonLabel, trackNames } from "@/lib/instrument-labels";
import { FileInformation } from "@/components/upload/FileInformation";
import { AudioUploader } from "@/components/upload/AudioUploader";
import { ProcessingProgress } from "./ProcessingProgress";
import { resourceWarning } from "@/lib/device";
import { formatTime } from "@/lib/audio/audio-buffer-utils";
import { formatDuration } from "@/hooks/useAudioProcessing";
import { cn } from "@/lib/utils";

const MODEL_SIZES = Object.fromEntries(INSTRUMENTS.map((i) => [i, STEM_MODELS[i].totalBytes])) as Record<Instrument, number>;

const sameSet = (a: readonly Instrument[], b: readonly Instrument[]) => a.length === b.length && a.every((x) => b.includes(x));

export function ProcessingPanel() {
  const s = useStudio();
  const { audio, processing, stem, selected, applied } = s;
  if (!audio) return null;
  const p = processing.progress;
  const running = !["idle", "complete", "cancelled", "error"].includes(p.stage);
  // Stems held for this file at the quality the next run would use.
  const processed = stem && stem.quality === s.prefs.quality ? stemInstruments(stem.stems) : [];
  const missing = selected.filter((i) => !processed.includes(i));
  const upToDate = !!stem && missing.length === 0 && sameSet(selected, applied);
  // Each model counted once: guitar and piano share one download and one run.
  const runs = planModelRuns(missing);
  const downloadBytes = downloadBytesFor(missing, (m) => !!s.cachedModels?.[m.stems[0]]);
  const work = {
    instruments: missing.length,
    models: runs.length,
    stems: producedStems(missing).length,
    outputsPerRun: Math.max(1, ...runs.map((r) => r.stems.length)),
  };
  const warning = missing.length > 0 ? resourceWarning(audio.info.durationSec, audio.info.sampleRate, s.caps, work, audio.info.channelCount) : null;
  const blocked = warning?.level === "block";
  const names = trackNames(applied);
  // Status readout while running, after an error or a cancel, and right after a run that produced
  // the current result; otherwise the hint explains what pressing the button will do.
  const showStatus = running || p.stage === "error" || p.stage === "cancelled" || (p.stage === "complete" && upToDate);

  return (
    <Panel aria-labelledby="song-title">
      <PanelHeader
        title="Song"
        icon={<Music2 />}
        actions={
          <>
            <AudioUploader compact />
            <Button variant="ghost" size="sm" className="min-h-9" onClick={s.clear} aria-label="Remove song from the studio">
              <Trash2 /> <span className="hidden sm:inline">Clear</span>
            </Button>
          </>
        }
      />
      <div className="border-b border-border px-4 pt-4 sm:px-5">
        <h1 id="song-title" className="truncate text-xl font-semibold tracking-tight text-foreground sm:text-2xl" title={audio.info.name}>
          {audio.info.baseName}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatTime(audio.info.durationSec)} total
          {stem && applied.length > 0 && ` · ${names.processed} · last separation took ${formatDuration(stem.elapsedSec)} on ${stem.backend === "webgpu" ? "WebGPU" : "CPU (WebAssembly)"}`}
        </p>
      </div>
      <div className="border-b border-border">
        <FileInformation />
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        <InstrumentPicker
          selected={selected}
          onChange={s.setSelected}
          disabled={running}
          cached={s.cachedModels ?? {}}
          sizes={MODEL_SIZES}
          processed={processed}
        />

        {warning && (
          <div
            role={warning.level === "info" ? "note" : "alert"}
            className={cn(
              "flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm",
              warning.level === "info" ? "border-blue/30 bg-blue/10 text-blue-soft" : "border-amber-500/30 bg-amber-500/10 text-amber-300",
            )}
          >
            {warning.level === "info" ? <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
            <span>{warning.message}</span>
          </div>
        )}

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          {!running ? (
            <Button
              key="start"
              size="lg"
              onClick={s.process}
              disabled={blocked || selected.length === 0 || upToDate}
              aria-describedby={showStatus ? undefined : "process-hint"}
              className="h-12 min-w-56 gap-2 rounded-xl bg-gradient-to-r from-violet to-[#6d5cf6] px-6 text-sm font-semibold tracking-[0.14em] text-white shadow-[0_0_24px_rgb(139_92_246/0.35)] hover:from-violet hover:to-violet hover:shadow-[0_0_32px_rgb(139_92_246/0.5)]"
            >
              {selected.length > 0 && missing.length === 0 ? <Zap className="size-4" /> : <Sparkles className="size-4" />}
              {removeButtonLabel(selected)}
            </Button>
          ) : (
            <Button key="cancel" size="lg" variant="outline" onClick={processing.userCancel} className="h-12 min-w-56 gap-2 rounded-xl text-sm font-semibold tracking-wider">
              <Square className="size-3.5" fill="currentColor" /> CANCEL
            </Button>
          )}
          <div className="min-w-0 flex-1">
            {showStatus ? (
              <ProcessingProgress progress={p} />
            ) : (
              <p id="process-hint" className="text-sm text-muted-foreground">
                {selected.length === 0
                  ? "Select at least one instrument above to start."
                  : upToDate
                    ? `The player already has ${names.processed.toLowerCase()} — change the selection or quality to process again.`
                    : missing.length === 0
                      ? "All selected instruments are already separated — applies instantly."
                      : `Runs the HTDemucs AI model${runs.length > 1 ? `s (${runs.length}, one after another)` : ""} on this device.${
                          downloadBytes > 0 ? ` Downloads ${formatDownloadSize(downloadBytes)} once; cached afterwards.` : " Models are already on this device."
                        }`}
              </p>
            )}
          </div>
        </div>

        {processing.error && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-destructive">
            <p className="font-medium">{processing.error.message}</p>
            {processing.error.detail && (
              <details className="mt-1.5 text-xs text-destructive/80">
                <summary className="cursor-pointer">Technical details</summary>
                <code className="mt-1 block break-all font-mono">{processing.error.detail}</code>
              </details>
            )}
          </div>
        )}
        {running && processing.hiddenDuringRun && (
          <p role="note" className="text-xs text-amber-300">
            This tab was in the background. Browsers may slow down or pause background tabs — keep DRUMLESS visible for the fastest processing.
          </p>
        )}
      </div>
    </Panel>
  );
}
