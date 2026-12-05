"use client";
import { useEffect, useMemo, useState } from "react";
import { Headphones, Keyboard } from "lucide-react";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { useStudio } from "@/components/studio/StudioProvider";
import { computeMixPeaks, sumStems } from "@/lib/audio/audio-buffer-utils";
import { trackNames } from "@/lib/instrument-labels";
import { MetronomeControls } from "./MetronomeControls";
import { Waveform } from "./Waveform";
import { PlaybackControls } from "./PlaybackControls";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";

const BUCKETS = 2400;

export function AudioPlayer() {
  const s = useStudio();
  useKeyboardShortcuts();
  const { state, engine } = s.player;
  const [reductionForPeaks, setReductionForPeaks] = useState(s.render.removalAmount);
  useEffect(() => {
    const t = setTimeout(() => setReductionForPeaks(s.render.removalAmount), 120);
    return () => clearTimeout(t);
  }, [s.render.removalAmount]);

  // Sum of the removed stems (the same signal the engine subtracts); recomputed only when the
  // applied result changes, not on every reduction tweak.
  const removedSum = useMemo(() => {
    if (!s.audio || !s.stem || s.applied.length === 0) return null;
    return sumStems(s.stem.stems, s.applied, s.audio.pcm.channels.length);
  }, [s.audio, s.stem, s.applied]);

  const peaks = useMemo(() => {
    if (!s.audio) return null;
    if (!removedSum || s.mode === "original") return s.audio.peaks;
    const [a, b] = s.mode === "removed" ? [0, 1] : [1, -reductionForPeaks];
    return computeMixPeaks(s.audio.pcm.channels, removedSum, a, b, BUCKETS);
  }, [s.audio, removedSum, s.mode, reductionForPeaks]);
  const names = trackNames(s.applied);

  if (!s.audio || !peaks) return null;
  return (
    <Panel aria-labelledby="player-title">
      <PanelHeader
        id="player-title"
        title="Player"
        icon={<Headphones />}
        actions={
          <span className="hidden items-center gap-1.5 text-xs text-muted-foreground md:inline-flex">
            <Keyboard className="size-3.5" aria-hidden="true" />
            Space play · ←/→ seek · 1/2/3 source · B A/B · L loop · M mute · C click
          </span>
        }
      />
      <div className="space-y-4 p-4 sm:p-5">
        <Waveform
          label={`${s.mode === "original" ? names.original : s.mode === "result" ? names.processed : names.removed} waveform`}
          peaks={peaks}
          ghostPeaks={s.mode !== "original" ? s.audio.peaks : null}
          accent={s.mode === "result" ? "violet" : s.mode === "removed" ? "amber" : "blue"}
          position={state.position}
          duration={state.duration}
          onSeek={(t) => engine?.seek(t)}
          loopRegion={s.loopRegion}
          onLoopRegion={s.setLoopRegion}
        />
        <PlaybackControls />
        <MetronomeControls
          className="border-t border-border pt-4"
          status={s.tempo}
          grid={s.grid}
          on={s.metronome}
          volume={s.metronomeVolume}
          onToggle={s.setMetronome}
          onVolume={s.setMetronomeVolume}
          onGridChange={s.setGrid}
          onReset={s.resetGrid}
          getSongTime={() => s.player.engine?.audiblePosition ?? null}
        />
      </div>
    </Panel>
  );
}
