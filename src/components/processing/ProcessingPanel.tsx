"use client";
import { AlertTriangle, Info, Music2, RotateCcw, Sparkles, Square, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { useStudio } from "@/components/studio/StudioProvider";
import { FileInformation } from "@/components/upload/FileInformation";
import { AudioUploader } from "@/components/upload/AudioUploader";
import { ProcessingProgress } from "./ProcessingProgress";
import { resourceWarning } from "@/lib/device";
import { formatTime } from "@/lib/audio/audio-buffer-utils";
import { formatDuration } from "@/hooks/useAudioProcessing";
import { cn } from "@/lib/utils";

export function ProcessingPanel() {
  const s = useStudio();
  const { audio, processing, stem } = s;
  if (!audio) return null;
  const p = processing.progress;
  const running = !["idle", "complete", "cancelled", "error"].includes(p.stage);
  const warning = resourceWarning(audio.info.durationSec, audio.info.sampleRate, s.caps);
  const blocked = warning?.level === "block";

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
          {stem && ` · drums separated in ${formatDuration(stem.elapsedSec)} on ${stem.backend === "webgpu" ? "WebGPU" : "CPU (WebAssembly)"}`}
        </p>
      </div>
      <div className="border-b border-border">
        <FileInformation />
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        {warning && !stem && (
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
              onClick={s.removeDrums}
              disabled={blocked}
              className="h-12 min-w-56 gap-2 rounded-xl bg-gradient-to-r from-violet to-[#6d5cf6] px-6 text-sm font-semibold tracking-[0.14em] text-white shadow-[0_0_24px_rgb(139_92_246/0.35)] hover:from-violet hover:to-violet hover:shadow-[0_0_32px_rgb(139_92_246/0.5)]"
            >
              {stem ? <RotateCcw className="size-4" /> : <Sparkles className="size-4" />}
              {stem ? "PROCESS AGAIN" : "REMOVE DRUMS"}
            </Button>
          ) : (
            <Button key="cancel" size="lg" variant="outline" onClick={processing.userCancel} className="h-12 min-w-56 gap-2 rounded-xl text-sm font-semibold tracking-wider">
              <Square className="size-3.5" fill="currentColor" /> CANCEL
            </Button>
          )}
          <div className="min-w-0 flex-1">
            {p.stage === "idle" ? (
              <p className="text-sm text-muted-foreground">
                Runs the HTDemucs AI model on this device. The first run downloads the model (~90 MB) once; it is cached afterwards.
              </p>
            ) : (
              <ProcessingProgress progress={p} />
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
