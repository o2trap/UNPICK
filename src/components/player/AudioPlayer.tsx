"use client";
import { useEffect, useMemo, useState } from "react";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { Kbd } from "@/components/ui/kbd";
import { useStudio } from "@/components/studio/StudioProvider";
import { computeMixPeaks, sumStems } from "@/lib/audio/audio-buffer-utils";
import { trackNames } from "@/lib/instrument-labels";
import { Waveform } from "./Waveform";
import { PlaybackControls } from "./PlaybackControls";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";

const BUCKETS = 2400;

/** Keyboard hints shown in the player header from md up. Shortcuts work at every size. */
const KEY_HINTS: [string[], string][] = [
  [["Space"], "play"],
  [["←", "→"], "seek"],
  [["1", "2", "3"], "source"],
  [["B"], "A/B"],
  [["L"], "loop"],
  [["M"], "mute"],
  [["C"], "click"],
];

/** 03 PLAYER: waveform well with bar/beat ruler, transport and monitor selector. */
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
        index="03"
        actions={
          <span className="hidden flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[12px] text-muted-foreground md:inline-flex">
            {KEY_HINTS.map(([keys, what]) => (
              <span key={what} className="inline-flex items-center gap-1">
                {keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
                <span>{what}</span>
              </span>
            ))}
          </span>
        }
      />
      <div className="space-y-4 p-4 md:p-5">
        <Waveform
          label={`${s.mode === "original" ? names.original : s.mode === "result" ? names.processed : names.removed} waveform`}
          peaks={peaks}
          ghostPeaks={s.mode !== "original" ? s.audio.peaks : null}
          accent={s.mode === "removed" ? "removed" : "default"}
          position={state.position}
          duration={state.duration}
          onSeek={(t) => engine?.seek(t)}
          loopRegion={s.loopRegion}
          onLoopRegion={s.setLoopRegion}
          grid={s.grid}
        />
        <PlaybackControls />
      </div>
    </Panel>
  );
}
