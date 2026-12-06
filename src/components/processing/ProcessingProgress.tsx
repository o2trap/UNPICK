"use client";
import type { ProcessingProgress as P } from "@/types/separation";
import { formatBytes } from "@/lib/audio/audio-buffer-utils";
import { formatDuration } from "@/hooks/useAudioProcessing";
import { cn } from "@/lib/utils";
import { Led } from "@/components/ui/led";
import { Progress } from "@/components/ui/progress";

const STEPS: { stage: P["stage"][]; label: string }[] = [
  { stage: ["loading-audio", "preparing"], label: "Prepare" },
  { stage: ["loading-model"], label: "Model" },
  { stage: ["analysing", "separating"], label: "Separate" },
  { stage: ["reconstructing", "finalising"], label: "Rebuild" },
];

/** Mono stage line over the 40-segment LED meter, then the four stages as an engraved strip. */
export function ProcessingProgress({ progress }: { progress: P }) {
  const running = !["idle", "complete", "cancelled", "error"].includes(progress.stage);
  const activeIdx = STEPS.findIndex((s) => s.stage.includes(progress.stage));
  const pct = Math.round(progress.fraction * 100);
  const facts: string[] = [];
  if (running) {
    if (progress.download && progress.stage === "loading-model")
      facts.push(`${progress.download.fromCache ? "From cache" : "Downloaded"} ${formatBytes(progress.download.loaded)} / ${formatBytes(progress.download.total)}`);
    if (progress.segment) facts.push(`Segment ${progress.segment.done}/${progress.segment.total}`);
    if (progress.backend) facts.push(progress.backend === "webgpu" ? "WebGPU" : "CPU (WebAssembly)");
  }
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {progress.stage === "complete" && <Led tone="ok" className="self-center" />}
        {progress.stage === "error" && <Led tone="destructive" className="self-center" />}
        <p className="readout text-[13px] text-foreground" role="status" aria-live="polite">
          {progress.message}
        </p>
        {running && progress.etaSec !== undefined && <span className="readout text-[13px] text-muted-foreground">{formatDuration(progress.etaSec)} remaining</span>}
        {running && <span className="readout ml-auto text-[13px] text-foreground">{pct}%</span>}
      </div>
      {running && (
        <>
          <Progress value={pct} aria-label="Processing progress" />
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <ol className="flex gap-4" aria-label="Processing stages">
              {STEPS.map((s, i) => (
                <li
                  key={s.label}
                  aria-current={i === activeIdx ? "step" : undefined}
                  className={cn("engraved flex items-center gap-1.5", i === activeIdx ? "text-foreground" : i < activeIdx ? "text-muted-foreground" : "text-faint")}
                >
                  <Led on={i <= activeIdx} tone={i === activeIdx ? "signal" : "foreground"} />
                  {s.label}
                </li>
              ))}
            </ol>
            {facts.length > 0 && <p className="readout text-[12px] text-muted-foreground">{facts.join(" · ")}</p>}
          </div>
        </>
      )}
    </div>
  );
}
