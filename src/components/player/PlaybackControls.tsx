"use client";
import { Pause, Play, Repeat, Square, Volume2, VolumeX, X } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { useStudio } from "@/components/studio/StudioProvider";
import { formatTime } from "@/lib/audio/audio-buffer-utils";
import { cn } from "@/lib/utils";
import type { MonitorMode } from "@/lib/audio/playback-engine";
import { trackNames } from "@/lib/instrument-labels";

const MODES: { id: MonitorMode; key: string }[] = [
  { id: "original", key: "1" },
  { id: "result", key: "2" },
  { id: "removed", key: "3" },
];

function IconButton({ label, onClick, active, children, className, disabled }: { label: string; onClick: () => void; active?: boolean; children: React.ReactNode; className?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex size-11 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40",
        active && "bg-blue/15 text-blue-soft hover:bg-blue/20 hover:text-blue-soft",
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
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => engine?.toggle()}
          aria-label={state.playing ? "Pause (Space)" : "Play (Space)"}
          title={state.playing ? "Pause (Space)" : "Play (Space)"}
          className="inline-flex size-12 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-transform duration-150 hover:scale-105 active:scale-95"
        >
          {state.playing ? <Pause className="size-5" fill="currentColor" /> : <Play className="ml-0.5 size-5" fill="currentColor" />}
        </button>
        <IconButton label="Stop (S)" onClick={() => engine?.stop()}>
          <Square className="size-4" fill="currentColor" />
        </IconButton>
        <IconButton label={s.loopRegion ? "Loop region (L)" : "Loop song (L)"} active={s.loop} onClick={() => s.setLoop(!s.loop)}>
          <Repeat className="size-4" />
        </IconButton>
        {s.loopRegion && (
          <button
            type="button"
            onClick={() => s.setLoopRegion(null)}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-blue/30 bg-blue/10 px-2 font-mono text-[11px] text-blue-soft tabular hover:bg-blue/20"
            aria-label="Clear loop region"
          >
            {formatTime(s.loopRegion[0])}–{formatTime(s.loopRegion[1])} <X className="size-3" aria-hidden="true" />
          </button>
        )}
        <div className="ml-2 font-mono text-sm tabular" aria-live="off">
          <span className="text-foreground">{formatTime(state.position)}</span>
          <span className="text-muted-foreground"> / {formatTime(state.duration)}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 lg:ml-auto">
        <div role="radiogroup" aria-label="Monitor source" className="flex rounded-lg border border-border bg-background p-0.5">
          {MODES.map((m) => {
            const disabled = m.id !== "original" && !hasStem;
            const active = s.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                onClick={() => s.setMode(m.id)}
                title={disabled ? "Remove an instrument first" : `${label(m.id)} (${m.key})`}
                className={cn(
                  "min-h-9 cursor-pointer rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40",
                  active && m.id === "original" && "bg-accent text-foreground",
                  active && m.id === "result" && "bg-violet text-white hover:text-white",
                  active && m.id === "removed" && "bg-amber-500/90 text-black hover:text-black",
                )}
              >
                {label(m.id)}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          disabled={!hasStem}
          onClick={() => s.setMode(s.mode === "original" ? "result" : "original")}
          title={`A/B: toggle ${names.original} ↔ ${names.processed} (B)`}
          aria-label={`A/B compare ${names.original.toLowerCase()} and ${names.processed.toLowerCase()} (B)`}
          className="min-h-9 cursor-pointer rounded-lg border border-border px-3 font-mono text-xs font-semibold tracking-wider text-muted-foreground transition-colors hover:border-violet/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
        >
          A/B
        </button>
        <div className="flex items-center gap-1">
          <IconButton label={s.muted ? "Unmute (M)" : "Mute (M)"} onClick={() => s.setMuted(!s.muted)} active={s.muted}>
            {s.muted || s.volume === 0 ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
          </IconButton>
          <Slider
            aria-label="Volume"
            className="w-28"
            min={0}
            max={1}
            step={0.01}
            value={[s.volume]}
            onValueChange={([v]) => s.setVolume(v)}
          />
        </div>
      </div>
    </div>
  );
}
