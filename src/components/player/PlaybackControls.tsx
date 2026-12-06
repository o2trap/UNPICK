"use client";
import { Pause, Play, Repeat, Square, Volume2, VolumeX, X } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { useStudio } from "@/components/studio/StudioProvider";
import { formatTime } from "@/lib/audio/audio-buffer-utils";
import { cn } from "@/lib/utils";
import type { MonitorMode } from "@/lib/audio/playback-engine";
import { trackNames } from "@/lib/instrument-labels";
import { timecode } from "./timecode";
import { onRadioGroupKeyDown, rovingTabIndex } from "@/components/ui/radio-keys";

const MODES: { id: MonitorMode; key: string }[] = [
  { id: "original", key: "1" },
  { id: "result", key: "2" },
  { id: "removed", key: "3" },
];

const keyFace =
  "relative inline-flex size-11 cursor-pointer items-center justify-center rounded-md border border-control-edge bg-secondary text-foreground shadow-key transition-colors duration-(--dur-press) hover:bg-accent active:translate-y-px active:shadow-none disabled:cursor-not-allowed disabled:bg-panel disabled:text-faint disabled:shadow-none";

/** Square transport key. With `active` set it latches and shows an LED in the top-right corner. */
function TransportKey({ label, onClick, active, children, className, disabled }: { label: string; onClick: () => void; active?: boolean; children: React.ReactNode; className?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        keyFace,
        active !== undefined && "after:absolute after:top-1.5 after:right-1.5 after:size-1.5 after:rounded-full after:bg-led-off",
        active && "after:bg-signal",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function PlaybackControls() {
  const s = useStudio();
  const { state, engine } = s.player;
  const hasStem = !!s.stem && s.applied.length > 0;
  const names = trackNames(s.applied);
  const label = (m: MonitorMode) => (m === "original" ? names.original : m === "result" ? names.processed : names.removed);
  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:gap-6">
      {/* Transport + timecode */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => engine?.toggle()}
          aria-label={state.playing ? "Pause (Space)" : "Play (Space)"}
          title={state.playing ? "Pause (Space)" : "Play (Space)"}
          className="inline-flex size-14 cursor-pointer items-center justify-center rounded-md border border-foreground bg-foreground text-background shadow-key transition-[transform,box-shadow] duration-(--dur-press) active:translate-y-px active:shadow-none md:size-12"
        >
          {state.playing ? <Pause className="size-5" fill="currentColor" strokeWidth={1.75} aria-hidden="true" /> : <Play className="ml-0.5 size-5" fill="currentColor" strokeWidth={1.75} aria-hidden="true" />}
        </button>
        <TransportKey label="Stop (S)" onClick={() => engine?.stop()}>
          <Square className="size-4" fill="currentColor" strokeWidth={1.75} aria-hidden="true" />
        </TransportKey>
        <TransportKey label={s.loopRegion ? "Loop region (L)" : "Loop song (L)"} active={s.loop} onClick={() => s.setLoop(!s.loop)}>
          <Repeat className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </TransportKey>
        {s.loopRegion && (
          <button
            type="button"
            onClick={() => s.setLoopRegion(null)}
            className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-md border border-signal px-2.5 font-mono text-[12px] text-foreground tabular hover:bg-accent"
            aria-label="Clear loop region"
          >
            <span className="text-muted-foreground">A</span> {formatTime(s.loopRegion[0])} <span className="text-muted-foreground">B</span> {formatTime(s.loopRegion[1])}
            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
        <div className="ml-2 flex items-baseline gap-2 readout" aria-live="off">
          <span className="text-[20px] leading-7 text-foreground">{timecode(state.position)}</span>
          <span className="text-[13px] text-muted-foreground">/ {timecode(state.duration)}</span>
        </div>
      </div>

      {/* Monitor selector, A/B, volume */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 xl:ml-auto">
        <div className="flex w-full items-center gap-3 sm:w-auto">
          <span className="engraved hidden text-muted-foreground sm:inline" aria-hidden="true">
            Monitor
          </span>
          <div role="radiogroup" aria-label="Monitor source" onKeyDown={onRadioGroupKeyDown} className="grid w-full grid-cols-3 overflow-hidden rounded-md border border-control-edge sm:flex sm:w-auto">
            {MODES.map((m, i) => {
              const disabled = m.id !== "original" && !hasStem;
              const active = s.mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={rovingTabIndex(MODES, i, (x) => s.mode === x.id, (x) => x.id !== "original" && !hasStem)}
                  disabled={disabled}
                  onClick={() => s.setMode(m.id)}
                  title={disabled ? "Remove a part first" : `${label(m.id)} (${m.key})`}
                  className={cn(
                    "relative inline-flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-2 px-2 text-center text-[13px] leading-tight font-medium text-muted-foreground transition-colors duration-(--dur-press) not-first:border-l focus-visible:z-10 focus-visible:-outline-offset-2 sm:px-3 not-first:border-control-edge hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent",
                    "before:size-2 before:shrink-0 before:rounded-full before:bg-led-off",
                    active && "bg-secondary text-foreground before:bg-signal",
                  )}
                >
                  {label(m.id)}
                </button>
              );
            })}
          </div>
        </div>
        <button
          type="button"
          disabled={!hasStem}
          onClick={() => s.setMode(s.mode === "original" ? "result" : "original")}
          title={`A/B: switch between ${names.original} and ${names.processed} (B)`}
          aria-label={`A/B compare ${names.original.toLowerCase()} and ${names.processed.toLowerCase()} (B)`}
          className={cn(keyFace, "w-auto px-3 font-mono text-[12px] font-medium tracking-wider")}
        >
          A/B
        </button>
        <div className="flex items-center gap-2">
          <TransportKey label={s.muted ? "Unmute (M)" : "Mute (M)"} onClick={() => s.setMuted(!s.muted)} active={s.muted}>
            {s.muted || s.volume === 0 ? <VolumeX className="size-4" strokeWidth={1.75} aria-hidden="true" /> : <Volume2 className="size-4" strokeWidth={1.75} aria-hidden="true" />}
          </TransportKey>
          <div className="w-44">
            <Slider aria-label="Volume" min={0} max={1} step={0.01} value={[s.volume]} onValueChange={([v]) => s.setVolume(v)} valueLabel={`${Math.round(s.volume * 100)}%`} />
          </div>
        </div>
      </div>
    </div>
  );
}
