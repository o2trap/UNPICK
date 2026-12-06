"use client";
import { useCallback, useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ACCEPT_ATTR } from "@/lib/audio/file-validation";
import { useStudio } from "@/components/studio/StudioProvider";
import { cn } from "@/lib/utils";

/** Four corner registration ticks drawn on the dropzone well (decorative). */
function RegistrationTicks({ active }: { active: boolean }) {
  const tick = cn("pointer-events-none absolute size-3 border-control-edge", active && "border-signal");
  return (
    <>
      <span aria-hidden="true" className={cn(tick, "top-2 left-2 border-t border-l")} />
      <span aria-hidden="true" className={cn(tick, "top-2 right-2 border-t border-r")} />
      <span aria-hidden="true" className={cn(tick, "bottom-2 left-2 border-b border-l")} />
      <span aria-hidden="true" className={cn(tick, "right-2 bottom-2 border-r border-b")} />
    </>
  );
}

function ErrorLine({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div role="alert" className={cn("flex items-start gap-3 border-l-2 border-l-destructive py-1 pl-3 text-sm text-foreground", className)}>
      <span className="shrink-0 pt-px font-mono text-[11px] leading-5 font-medium tracking-[0.08em] text-destructive">ERROR</span>
      <span className="flex-1">{children}</span>
    </div>
  );
}

export function AudioUploader({ compact = false }: { compact?: boolean }) {
  const { upload } = useStudio();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const busy = upload.status.state === "reading";
  const reading = upload.status.state === "reading" ? upload.status : null;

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
        <Button variant="ghost" size="sm" className="min-h-11 px-2.5" onClick={() => input.current?.click()} disabled={busy} aria-label={reading ? reading.message : "Replace song"}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          <span>{reading ? `${reading.message}…` : "Replace"}</span>
        </Button>
        {upload.status.state === "error" && (
          <div role="alert" className="fixed inset-x-4 bottom-20 z-50 mx-auto flex max-w-lg items-start gap-3 rounded-md border border-border border-l-2 border-l-destructive bg-panel px-3.5 py-3 text-sm text-foreground md:bottom-4">
            <span className="shrink-0 pt-px font-mono text-[11px] leading-5 font-medium tracking-[0.08em] text-destructive">ERROR</span>
            <span className="flex-1">{upload.status.message} The song you had open is still loaded.</span>
            <button type="button" onClick={upload.reset} className="-my-3 -mr-2 inline-flex min-h-11 cursor-pointer items-center px-2 text-xs underline decoration-control-edge underline-offset-4 hover:decoration-foreground">
              Dismiss
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="flex h-full flex-col">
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
          "relative flex min-h-55 flex-1 cursor-pointer flex-col justify-between gap-8 rounded-md border border-control-edge bg-well p-5 shadow-well md:min-h-90 md:p-8",
          "hover:border-muted-foreground",
          drag && "border-signal bg-signal-wash outline-1 outline-signal",
          busy && "cursor-progress",
        )}
      >
        <RegistrationTicks active={drag} />
        <span className="engraved text-muted-foreground">Input</span>

        <div className="space-y-2">
          <p className="heading-type text-2xl leading-[30px] text-foreground">
            {reading ? `${reading.message}…` : drag ? "Let go to load it" : "Load a song"}
          </p>
          <p className="readout truncate text-[13px] text-muted-foreground">{reading ? reading.fileName : "MP3 · WAV · FLAC, up to 30 min"}</p>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          {busy ? (
            <span className="inline-flex h-11 items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-signal" strokeWidth={1.75} aria-hidden="true" />
              Reading the file on this device
            </span>
          ) : (
            <>
              {/* A look-alike, not a second button: the whole well is the button (no nested interactive). */}
              <span aria-hidden="true" className={cn(buttonVariants({ variant: "light", size: "lg" }), "pointer-events-none w-full sm:w-auto")}>
                <Upload aria-hidden="true" /> Browse files
              </span>
              <span className="text-sm text-muted-foreground">or drop it here</span>
            </>
          )}
        </div>
      </div>
      {upload.status.state === "error" && <ErrorLine className="mt-3">{upload.status.message}</ErrorLine>}
    </div>
  );
}
