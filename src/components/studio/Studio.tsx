"use client";
import { useEffect } from "react";
import { ShieldCheck, Cpu, AudioLines } from "lucide-react";
import { useStudio } from "./StudioProvider";
import { AudioUploader } from "@/components/upload/AudioUploader";
import { ProcessingPanel } from "@/components/processing/ProcessingPanel";
import { ProcessingSettings } from "@/components/processing/ProcessingSettings";
import { AudioPlayer } from "@/components/player/AudioPlayer";
import { ExportPanel } from "@/components/export/ExportPanel";

export const PRIVACY_STATEMENT = "Your music never leaves your device. All drum removal and audio processing happens locally in your browser.";

export function Studio() {
  const { audio, player } = useStudio();
  // Don't keep playing audio with no visible controls after navigating away.
  useEffect(() => () => player.engine?.pause(), [player.engine]);
  if (!audio) {
    return (
      <div className="mx-auto max-w-6xl px-4 pb-8 pt-10 sm:px-6 sm:pt-16">
        <div className="mx-auto max-w-3xl text-center">
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-violet-soft">AI drum removal for drummers</p>
          <h1 className="text-balance text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
            Take the drums out.<br className="hidden sm:block" /> <span className="bg-gradient-to-r from-violet-soft to-blue-soft bg-clip-text text-transparent">You play them.</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-pretty text-base leading-relaxed text-muted-foreground">
            Drop in any song. DRUMLESS separates the drums — or the bass, vocals or other instruments you choose — from the mix with state-of-the-art AI models running on your own hardware, detects the tempo for a built-in metronome, and lets you play along to the rest of the band.
          </p>
        </div>
        <div className="mx-auto mt-10 max-w-3xl">
          <AudioUploader />
          <p className="mt-4 flex items-center justify-center gap-2 text-center text-sm text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
            {PRIVACY_STATEMENT}
          </p>
        </div>
        <ul className="mx-auto mt-14 grid max-w-4xl gap-4 sm:grid-cols-3">
          {[
            { icon: AudioLines, title: "Real source separation", body: "Meta's HTDemucs v4 models for drums, bass, vocals, guitar, piano and other — the same networks used in pro stem tools, not an EQ trick. Each model (about 60–90 MB) downloads the first time you remove one of its instruments, then stays cached." },
            { icon: ShieldCheck, title: "100% on-device", body: "No uploads, no servers, no accounts. Files are read into this tab's memory only." },
            { icon: Cpu, title: "WebGPU accelerated", body: "Uses your GPU where the browser supports WebGPU, with a multi-threaded WebAssembly fallback. Tempo detection and the metronome work instantly, before any model runs." },
          ].map(({ icon: Icon, title, body }) => (
            <li key={title} className="rounded-xl border border-border bg-panel p-5">
              <Icon className="size-5 text-violet-soft" aria-hidden="true" />
              <h2 className="mt-3 text-sm font-semibold text-foreground">{title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
      <ProcessingPanel />
      <AudioPlayer />
      <ProcessingSettings />
      <ExportPanel />
      <p className="flex items-center justify-center gap-2 pt-2 text-center text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5 text-success" aria-hidden="true" /> {PRIVACY_STATEMENT}
      </p>
    </div>
  );
}
