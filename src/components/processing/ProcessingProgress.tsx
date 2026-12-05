"use client";
import { CheckCircle2, Cpu, Loader2, XCircle, Zap } from "lucide-react";
import type { ProcessingProgress as P } from "@/types/separation";
import { formatBytes } from "@/lib/audio/audio-buffer-utils";
import { formatDuration } from "@/hooks/useAudioProcessing";
import { cn } from "@/lib/utils";

const STEPS: { stage: P["stage"][]; label: string }[] = [
  { stage: ["loading-audio", "preparing"], label: "Prepare" },
  { stage: ["loading-model"], label: "Model" },
  { stage: ["analysing", "separating"], label: "Separate" },
  { stage: ["reconstructing", "finalising"], label: "Rebuild" },
];

export function ProcessingProgress({ progress }: { progress: P }) {
  const running = !["idle", "complete", "cancelled", "error"].includes(progress.stage);
  const activeIdx = STEPS.findIndex((s) => s.stage.includes(progress.stage));
  const pct = Math.round(progress.fraction * 100);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2.5">
        {running ? (
          <Loader2 className="size-4 animate-spin text-violet-soft" aria-hidden="true" />
        ) : progress.stage === "complete" ? (
          <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
        ) : progress.stage === "error" ? (
          <XCircle className="size-4 text-destructive" aria-hidden="true" />
        ) : null}
        <p className="text-sm font-medium text-foreground" role="status" aria-live="polite">
          {progress.message}
        </p>
        {running && <span className="ml-auto font-mono text-sm text-foreground tabular">{pct}%</span>}
      </div>
      {running && (
        <>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Processing progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <div className="h-full rounded-full bg-gradient-to-r from-violet to-blue transition-[width] duration-300 ease-out" style={{ width: `${Math.max(1, pct)}%` }} />
          </div>
          <ol className="grid grid-cols-4 gap-2" aria-label="Processing stages">
            {STEPS.map((s, i) => (
              <li
                key={s.label}
                aria-current={i === activeIdx ? "step" : undefined}
                className={cn(
                  "border-t-2 pt-1.5 text-[11px] uppercase tracking-wider",
                  i < activeIdx ? "border-violet/60 text-muted-foreground" : i === activeIdx ? "border-violet text-foreground" : "border-border text-muted-foreground/60",
                )}
              >
                {s.label}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs text-muted-foreground tabular">
            {progress.download && progress.stage === "loading-model" && (
              <span>
                {progress.download.fromCache ? "Cache" : "Download"} {formatBytes(progress.download.loaded)} / {formatBytes(progress.download.total)}
              </span>
            )}
            {progress.segment && <span>Segment {progress.segment.done}/{progress.segment.total}</span>}
            {progress.etaSec !== undefined && <span>≈ {formatDuration(progress.etaSec)} remaining</span>}
            {progress.backend && (
              <span className="inline-flex items-center gap-1">
                {progress.backend === "webgpu" ? <Zap className="size-3" aria-hidden="true" /> : <Cpu className="size-3" aria-hidden="true" />}
                {progress.backend === "webgpu" ? "WebGPU" : "WebAssembly (CPU)"}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
