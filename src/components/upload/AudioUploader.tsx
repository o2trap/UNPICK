"use client";
import { useCallback, useRef, useState } from "react";
import { AlertCircle, FileAudio, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ACCEPT_ATTR } from "@/lib/audio/file-validation";
import { useStudio } from "@/components/studio/StudioProvider";
import { cn } from "@/lib/utils";

export function AudioUploader({ compact = false }: { compact?: boolean }) {
  const { upload } = useStudio();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const busy = upload.status.state === "reading";

  const pick = useCallback(
    (files: FileList | null) => {
      const f = files?.[0];
      if (f) void upload.importFile(f);
    },
    [upload],
  );

  const hidden = (
    <input
      ref={input}
      type="file"
      accept={ACCEPT_ATTR}
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        pick(e.target.files);
        e.target.value = "";
      }}
    />
  );

  if (compact) {
    return (
      <>
        {hidden}
        <Button variant="outline" size="sm" onClick={() => input.current?.click()} disabled={busy} className="min-h-9">
          {busy ? <Loader2 className="animate-spin" /> : <Upload />}
          <span className="hidden sm:inline">{busy && upload.status.state === "reading" ? `${upload.status.message}…` : "Replace song"}</span>
        </Button>
        {upload.status.state === "error" && (
          <div role="alert" className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-lg items-start gap-2.5 rounded-lg border border-destructive/40 bg-popover px-3.5 py-3 text-sm text-destructive shadow-lg">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">{upload.status.message} The current song is still loaded.</span>
            <button type="button" onClick={upload.reset} className="cursor-pointer text-xs underline underline-offset-4">Dismiss</button>
          </div>
        )}
      </>
    );
  }

  return (
    <div>
      {hidden}
      <div
        role="button"
        tabIndex={0}
        aria-label="Import a song: drop an MP3, WAV or FLAC file here, or press Enter to browse"
        aria-busy={busy}
        onClick={() => !busy && input.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !busy) {
            e.preventDefault();
            input.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (!busy) pick(e.dataTransfer.files);
        }}
        className={cn(
          "group relative flex min-h-64 cursor-pointer flex-col items-center justify-center gap-4 overflow-hidden rounded-xl border border-dashed border-input bg-panel px-6 py-12 text-center transition-colors duration-200",
          "hover:border-violet/60 hover:bg-panel-raised",
          drag && "border-violet bg-violet/[0.06]",
          busy && "cursor-progress",
        )}
      >
        <WaveBackdrop />
        <div className={cn("relative flex size-14 items-center justify-center rounded-2xl border border-border bg-panel-raised text-violet-soft transition-transform duration-200", drag && "scale-110")}>
          {busy ? <Loader2 className="size-6 animate-spin" aria-hidden="true" /> : <FileAudio className="size-6" aria-hidden="true" />}
        </div>
        <div className="relative space-y-1.5">
          <p className="text-lg font-medium text-foreground">
            {busy && upload.status.state === "reading" ? `${upload.status.message}…` : drag ? "Drop to import" : "Drop a song here"}
          </p>
          <p className="text-sm text-muted-foreground">
            {busy && upload.status.state === "reading" ? upload.status.fileName : "MP3, WAV or FLAC · read directly from your device, never uploaded"}
          </p>
        </div>
        {!busy && (
          <Button type="button" tabIndex={-1} className="relative min-h-10 px-4" onClick={(e) => { e.stopPropagation(); input.current?.click(); }}>
            <Upload /> Browse files
          </Button>
        )}
      </div>
      {upload.status.state === "error" && (
        <div role="alert" className="mt-3 flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{upload.status.message}</span>
        </div>
      )}
    </div>
  );
}

function WaveBackdrop() {
  const bars = Array.from({ length: 64 }, (_, i) => 0.25 + 0.75 * Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.11)));
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 flex h-24 items-end gap-[3px] px-6 opacity-[0.12]">
      {bars.map((h, i) => (
        <span key={i} className="flex-1 rounded-t-sm bg-gradient-to-t from-violet to-blue" style={{ height: `${h * 100}%` }} />
      ))}
    </div>
  );
}
