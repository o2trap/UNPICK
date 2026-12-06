"use client";
import { useEffect } from "react";
import { Pause, Play } from "lucide-react";
import { useStudio } from "./StudioProvider";
import { AudioUploader } from "@/components/upload/AudioUploader";
import { ProcessingPanel } from "@/components/processing/ProcessingPanel";
import { AudioPlayer } from "@/components/player/AudioPlayer";
import { TempoPanel } from "@/components/player/TempoPanel";
import { ExportPanel } from "@/components/export/ExportPanel";
import { timecode } from "@/components/player/timecode";
import { displayBpm } from "@/lib/audio/metronome";
import { cn } from "@/lib/utils";

export const PRIVACY_STATEMENT = "Your music never leaves your device. All drum removal and audio processing happens locally in your browser.";

const SIGNAL_PATH: [string, string, string][] = [
  ["01", "Load", "An MP3, WAV or FLAC from this computer or phone."],
  ["02", "Pick parts", "Drums, bass, vocals, guitar, piano or everything else."],
  ["03", "Separate", "HTDemucs runs here, in the browser. Faster where WebGPU is available."],
  ["04", "Play along or export", "Loop a section, run the click, or save a WAV or MP3."],
];

const SPECS = ["Chrome, Edge, Firefox, Safari 17+", "About 90 MB per model, saved after first use", "Guitar and piano share one 60 MB model"];

function EmptyStudio() {
  return (
    <div className="page-container pt-8 pb-12 md:pt-12">
      <div className="grid gap-8 lg:grid-cols-12 lg:grid-rows-[auto_1fr] lg:gap-x-4 lg:gap-y-10">
        {/* Intro: first in reading order, right-hand column at desktop width */}
        <div className="lg:col-span-5 lg:col-start-8 lg:row-start-1 lg:pl-6">
          <p className="engraved mb-4 text-muted-foreground">Studio</p>
          <h1 className="heading-type text-[32px] leading-9 text-balance text-foreground lg:text-[44px] lg:leading-[48px]">Take a part out. Play it yourself.</h1>
          <p className="mt-4 max-w-[46ch] text-[15px] leading-6 text-pretty text-foreground">
            Load a song, pick what to remove, and practise along to what&apos;s left.
          </p>
          <p className="mt-3 max-w-[46ch] text-[13px] leading-[18px] text-muted-foreground">{PRIVACY_STATEMENT}</p>
        </div>

        <div className="lg:col-span-7 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:self-stretch">
          <AudioUploader />
        </div>

        <section aria-labelledby="signal-path" className="lg:col-span-5 lg:col-start-8 lg:row-start-2 lg:pl-6">
          <h2 id="signal-path" className="engraved text-muted-foreground">
            Signal path
          </h2>
          <ol className="mt-3 border-t border-border">
            {SIGNAL_PATH.map(([n, title, body]) => (
              <li key={n} className="grid grid-cols-[2.5rem_1fr] gap-x-2 border-b border-border py-3">
                <span className="readout pt-px text-[12px] text-signal">{n}</span>
                <span>
                  <span className="block text-[14px] font-medium text-foreground">{title}</span>
                  <span className="block text-[13px] leading-[18px] text-muted-foreground">{body}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <p className="readout mt-10 flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-3 text-[12px] leading-4 text-muted-foreground">
        {SPECS.map((x, i) => (
          <span key={x}>
            {i > 0 && (
              <span aria-hidden="true" className="mr-3 text-faint">
                ·
              </span>
            )}
            {x}
          </span>
        ))}
      </p>
    </div>
  );
}

/**
 * Phone-only bottom bar (md:hidden, so it leaves the accessibility tree on wider screens): play,
 * timecode, BPM and the click, so a drummer with sticks in hand never has to scroll back up. It
 * only mirrors player and metronome state. Distinct accessible names and no ids keep it from
 * matching the main controls.
 */
function MiniTransport() {
  const s = useStudio();
  const { state, engine } = s.player;
  return (
    <div
      data-mini-transport=""
      role="region"
      aria-label="Transport (bottom bar)"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-panel pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <div className="flex h-16 items-center gap-3 px-4">
        <button
          type="button"
          onClick={() => engine?.toggle()}
          aria-label="Play or pause (bottom bar)"
          aria-pressed={state.playing}
          className="inline-flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-md border border-foreground bg-foreground text-background shadow-key active:translate-y-px active:shadow-none"
        >
          {state.playing ? <Pause className="size-5" fill="currentColor" strokeWidth={1.75} aria-hidden="true" /> : <Play className="ml-0.5 size-5" fill="currentColor" strokeWidth={1.75} aria-hidden="true" />}
        </button>
        <span className="readout min-w-0 flex-1 truncate text-[17px] text-foreground" aria-hidden="true">
          {timecode(state.position)}
        </span>
        <span className="readout shrink-0 text-[13px] text-muted-foreground" aria-hidden="true">
          {s.grid ? displayBpm(s.grid).toFixed(1) : "---.-"} <span className="engraved">BPM</span>
        </span>
        <button
          type="button"
          onClick={() => s.setMetronome(!s.metronome)}
          disabled={!s.grid}
          aria-label="Metronome on or off (bottom bar)"
          aria-pressed={s.metronome}
          className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-md border border-control-edge bg-secondary px-3 text-foreground shadow-key active:translate-y-px active:shadow-none disabled:cursor-not-allowed disabled:bg-panel disabled:text-faint disabled:shadow-none"
        >
          <span aria-hidden="true" className={cn("size-2 rounded-full", s.metronome ? "bg-signal" : "bg-led-off")} />
          <span className="engraved">Click</span>
        </button>
      </div>
    </div>
  );
}

export function Studio() {
  const { audio, player } = useStudio();
  // Don't keep playing audio with no visible controls after navigating away.
  useEffect(() => () => player.engine?.pause(), [player.engine]);
  if (!audio) return <EmptyStudio />;
  return (
    <>
      <div className="page-container space-y-4 py-4 md:py-6">
        <ProcessingPanel />
        <AudioPlayer />
        <div className="grid items-start gap-4 lg:grid-cols-12">
          <TempoPanel className="lg:col-span-7" />
          <ExportPanel className="lg:col-span-5" />
        </div>
      </div>
      <MiniTransport />
    </>
  );
}
