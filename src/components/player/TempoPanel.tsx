"use client";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { useStudio } from "@/components/studio/StudioProvider";
import { formatDownloadSize } from "@/lib/instrument-labels";
import { followChoices } from "@/lib/audio/metronome-source";
import { STEM_MODELS } from "@/lib/separation/model-config";
import { resourceWarning } from "@/lib/device";
import { MetronomeControls, type FollowControls } from "./MetronomeControls";

/** 04 TEMPO: BPM readout, beat lamps, metronome and the tempo editor. */
export function TempoPanel({ className }: { className?: string }) {
  const s = useStudio();
  if (!s.audio) return null;
  const p = s.processing.progress;
  const separationRunning = !["idle", "complete", "cancelled", "error"].includes(p.stage);
  const tooLong = resourceWarning(s.audio.info.durationSec, s.audio.info.sampleRate, s.caps, 1, s.audio.info.channelCount)?.level === "block";
  const follow: FollowControls = {
    choices: followChoices(s.follow, s.stem?.stems),
    source: s.follow.source,
    pending: s.follow.pending,
    separating: s.metronomeSeparating ? { instrument: s.metronomeSeparating, fraction: separationRunning ? p.fraction : 0 } : null,
    canSeparate: !separationRunning && !tooLong,
    separateBlocked: separationRunning ? "Wait for the current separation to finish." : tooLong ? "This song is too long to separate on this device." : undefined,
    separationFailed: s.metronomeSeparationFailed,
    separateNote: (i) => (s.cachedModels?.[i] ? "" : `${formatDownloadSize(STEM_MODELS[i].totalBytes)} download`),
    onSelect: s.setFollowSource,
    onSeparate: (i) => void s.separateForMetronome(i),
  };
  const { state, engine } = s.player;
  const position = state.playing ? (engine?.audiblePosition ?? state.position) : null;

  return (
    <Panel aria-labelledby="tempo-title" className={className}>
      <PanelHeader id="tempo-title" index="04" title="Tempo" />
      <div className="p-4 md:p-5">
        <MetronomeControls
          status={s.tempo}
          grid={s.grid}
          on={s.metronome}
          volume={s.metronomeVolume}
          onToggle={s.setMetronome}
          onVolume={s.setMetronomeVolume}
          onGridChange={s.setGrid}
          onReset={s.resetGrid}
          getSongTime={() => s.player.engine?.audiblePosition ?? null}
          follow={follow}
          position={position}
        />
      </div>
    </Panel>
  );
}
