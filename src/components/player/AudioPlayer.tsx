"use client";
import { useEffect, useMemo, useState } from "react";
import { Headphones, Keyboard } from "lucide-react";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { useStudio } from "@/components/studio/StudioProvider";
import { computeMixPeaks } from "@/lib/audio/audio-buffer-utils";
import { Waveform } from "./Waveform";
import { PlaybackControls } from "./PlaybackControls";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";

const BUCKETS = 2400;

export function AudioPlayer() {
  const s = useStudio();
  useKeyboardShortcuts();
  const { state, engine } = s.player;
  const [reductionForPeaks, setReductionForPeaks] = useState(s.render.drumReduction);
  useEffect(() => {
    const t = setTimeout(() => setReductionForPeaks(s.render.drumReduction), 120);
    return () => clearTimeout(t);
  }, [s.render.drumReduction]);

  const peaks = useMemo(() => {
    if (!s.audio) return null;
    if (!s.stem || s.mode === "original") return s.audio.peaks;
    const [a, b] = s.mode === "drums" ? [0, 1] : [1, -reductionForPeaks];
    return computeMixPeaks(s.audio.pcm.channels, s.stem.drums, a, b, BUCKETS);
  }, [s.audio, s.stem, s.mode, reductionForPeaks]);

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
            Space play · ←/→ seek · 1/2/3 source · B A/B · L loop · M mute
          </span>
        }
      />
      <div className="space-y-4 p-4 sm:p-5">
        <Waveform
          label={s.mode === "original" ? "Original waveform" : s.mode === "drumless" ? "Drumless waveform" : "Drum stem waveform"}
          peaks={peaks}
          ghostPeaks={s.mode !== "original" ? s.audio.peaks : null}
          accent={s.mode === "drumless" ? "violet" : s.mode === "drums" ? "amber" : "blue"}
          position={state.position}
          duration={state.duration}
          onSeek={(t) => engine?.seek(t)}
          loopRegion={s.loopRegion}
          onLoopRegion={s.setLoopRegion}
        />
        <PlaybackControls />
      </div>
    </Panel>
  );
}
