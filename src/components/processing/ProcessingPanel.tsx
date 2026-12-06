"use client";
import { Button } from "@/components/ui/button";
import { PanelHeader } from "@/components/ui/panel";
import { stemInstruments, useStudio } from "@/components/studio/StudioProvider";
import { InstrumentPicker, InstrumentPickerActions } from "./InstrumentPicker";
import { ProcessingSettings } from "./ProcessingSettings";
import { INSTRUMENTS, type Instrument } from "@/types/separation";
import { downloadBytesFor, planModelRuns, producedStems, STEM_MODELS } from "@/lib/separation/model-config";
import { formatDownloadSize, removeButtonLabel, trackNames } from "@/lib/instrument-labels";
import { FileInformation } from "@/components/upload/FileInformation";
import { AudioUploader } from "@/components/upload/AudioUploader";
import { ProcessingProgress } from "./ProcessingProgress";
import { resourceWarning } from "@/lib/device";
import { formatDuration } from "@/hooks/useAudioProcessing";
import { cn } from "@/lib/utils";

const MODEL_SIZES = Object.fromEntries(INSTRUMENTS.map((i) => [i, STEM_MODELS[i].totalBytes])) as Record<Instrument, number>;

const sameSet = (a: readonly Instrument[], b: readonly Instrument[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Module faceplate as a plain div (the song and parts modules share one labelled <section>). */
const moduleFace = "rounded-lg border border-border bg-panel";

/**
 * 01 SONG and 02 PARTS. Both sit in one <section aria-labelledby="song-title"> so the song's
 * status, progress and errors stay together (the e2e progress log observes this element).
 */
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
    <section aria-labelledby="song-title" className="space-y-4">
      {/* 01 SONG */}
      <div className={moduleFace}>
        <PanelHeader
          title="Song"
          index="01"
          actions={
            <>
              <AudioUploader compact />
              <Button variant="ghost" size="sm" className="min-h-11 px-2.5" onClick={s.clear} aria-label="Remove song from the studio">
                Clear
              </Button>
            </>
          }
        />
        <div className="space-y-3 px-4 py-4 md:px-5">
          <div className="min-w-0">
            <h1 id="song-title" className="heading-type truncate text-xl leading-7 text-foreground" title={audio.info.name}>
              {audio.info.baseName}
            </h1>
            {stem && applied.length > 0 && (
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {names.processed}. Last separation took <span className="readout">{formatDuration(stem.elapsedSec)}</span> on{" "}
                {stem.backend === "webgpu" ? "WebGPU" : "the CPU (WebAssembly)"}.
              </p>
            )}
          </div>
          <FileInformation />
        </div>
      </div>

      {/* 02 PARTS */}
      <div className={moduleFace}>
        <PanelHeader
          id="parts-title"
          title="Parts to remove"
          index="02"
          actions={<InstrumentPickerActions selected={selected} onChange={s.setSelected} disabled={running} />}
        />
        <div className="space-y-4 p-4 md:p-5">
          <div className="grid gap-4 lg:grid-cols-12 lg:gap-4">
            <div className="lg:col-span-9">
              <InstrumentPicker
                selected={selected}
                onChange={s.setSelected}
                disabled={running}
                cached={s.cachedModels ?? {}}
                sizes={MODEL_SIZES}
                processed={processed}
                labelledBy="parts-title"
              />
            </div>
            <div className="flex flex-col gap-3 lg:col-span-3">
              {!running ? (
                <Button
                  key="start"
                  variant="signal"
                  size="xl"
                  onClick={s.process}
                  disabled={blocked || selected.length === 0 || upToDate}
                  aria-describedby={showStatus ? undefined : "process-hint"}
                  className="w-full xl:h-20"
                >
                  {removeButtonLabel(selected)}
                </Button>
              ) : (
                <Button key="cancel" size="xl" variant="outline" onClick={processing.userCancel} className="cta-type w-full xl:h-20">
                  CANCEL
                </Button>
              )}
              {!showStatus && (
                <p id="process-hint" className="text-[13px] leading-[18px] text-muted-foreground">
                  {selected.length === 0
                    ? "Nothing picked yet."
                    : upToDate
                      ? `The player already has ${names.processed.toLowerCase()}. Change the parts or the quality to run it again.`
                      : missing.length === 0
                        ? "Already separated, so this applies straight away."
                        : `Runs HTDemucs on this computer${runs.length > 1 ? `, ${runs.length} models one after another` : ""}.${
                            downloadBytes > 0 ? ` Downloads ${formatDownloadSize(downloadBytes)} the first time.` : " The models are already here."
                          }`}
                </p>
              )}
            </div>
          </div>

          {warning && (
            <div
              role={warning.level === "info" ? "note" : "alert"}
              className={cn("flex items-start gap-3 py-1 pl-3 text-[13px] text-foreground", warning.level === "info" ? "border-l border-l-signal" : "border-l-2 border-l-destructive")}
            >
              <span className={cn("shrink-0 pt-px font-mono text-[11px] leading-5 font-medium tracking-[0.08em]", warning.level === "info" ? "text-signal" : "text-destructive")}>
                {warning.level === "info" ? "NOTE" : "WARNING"}
              </span>
              <span>{warning.message}</span>
            </div>
          )}

          {showStatus && (
            <div className="border-t border-border pt-4">
              <ProcessingProgress progress={p} />
            </div>
          )}

          {processing.error && (
            <div role="alert" className="grid grid-cols-[auto_1fr] gap-x-3 border-l-2 border-l-destructive py-1 pl-3 text-[13px] text-foreground">
              <span className="row-span-2 pt-px font-mono text-[11px] leading-5 font-medium tracking-[0.08em] text-destructive">ERROR</span>
              <p className="font-medium">{processing.error.message}</p>
              {processing.error.detail && (
                <details className="col-start-2 mt-1.5 text-xs text-muted-foreground">
                  <summary className="inline-flex min-h-11 cursor-pointer items-center">Details</summary>
                  <code className="mt-1 block font-mono break-all">{processing.error.detail}</code>
                </details>
              )}
            </div>
          )}
          {running && processing.hiddenDuringRun && (
            <p role="note" className="flex items-start gap-3 text-[13px] text-foreground">
              <span className="shrink-0 pt-px font-mono text-[11px] leading-5 font-medium tracking-[0.08em] text-signal">NOTE</span>
              Keep this tab in front while it works. Browsers slow down background tabs.
            </p>
          )}

          <div className="border-t border-border pt-4">
            <ProcessingSettings />
          </div>
        </div>
      </div>
    </section>
  );
}
