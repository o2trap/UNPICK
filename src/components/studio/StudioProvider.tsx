"use client";
/**
 * Holds the studio session (imported audio, separated stems, tempo grid, settings, player) in the
 * root layout so it survives client-side navigation between pages. Audio only ever lives in this
 * tab's memory.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ImportedAudio } from "@/types/audio";
import type { Backend, Instrument, StemSet } from "@/types/separation";
import type { BeatGrid, TempoStatus } from "@/types/tempo";
import { analyzeTempo } from "@/lib/audio/tempo-analyzer";
import {
  INITIAL_FOLLOW,
  activeStatus,
  analysisCancelled,
  analysisDone,
  analysisFailed,
  analysisStarted,
  needsAnalysis,
  selectSource,
  type FollowSource,
  type FollowState,
  type FollowStep,
} from "@/lib/audio/metronome-source";
import { cachedModelSummary } from "@/lib/storage/model-cache";
import { resolveSelection, sortInstruments } from "@/lib/instrument-labels";
import { useAudioUpload } from "@/hooks/useAudioUpload";
import { useAudioProcessing, type RunOutcome } from "@/hooks/useAudioProcessing";
import { useAudioPlayer } from "@/hooks/useAudioPlayer";
import { useExport } from "@/hooks/useExport";
import { DEFAULT_PREFERENCES, loadPreferences, savePreferences, type Preferences } from "@/lib/settings";
import { DEFAULT_RENDER, type RenderSettings } from "@/lib/audio/audio-reconstruction";
import { detectCapabilities, type DeviceCapabilities } from "@/lib/device";
import { requestPersistentStorage } from "@/lib/pwa";
import type { MonitorMode } from "@/lib/audio/playback-engine";

/**
 * Stems separated for the current file at one quality. Separating more instruments later at the
 * same quality adds to this set; a run at another quality replaces it.
 */
export interface StemResult {
  stems: StemSet;
  /** Backend and duration of the most recent worker run that contributed to `stems`. */
  backend: Backend;
  elapsedSec: number;
  quality: Preferences["quality"];
}

/** Instruments with a stem in `set`, in canonical order. */
export function stemInstruments(set: StemSet | null | undefined): Instrument[] {
  if (!set) return [];
  return sortInstruments((Object.keys(set) as Instrument[]).filter((i) => !!set[i]?.length));
}

function useStudioState() {
  const [audio, setAudio] = useState<ImportedAudio | null>(null);
  const [stem, setStem] = useState<StemResult | null>(null);
  const [prefs, setPrefsState] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [render, setRenderState] = useState<RenderSettings>(DEFAULT_RENDER);
  const [volume, setVolumeState] = useState(0.9);
  const [muted, setMutedState] = useState(false);
  const [mode, setModeState] = useState<MonitorMode>("original");
  const [loop, setLoopState] = useState(false);
  const [loopRegion, setLoopRegionState] = useState<[number, number] | null>(null);
  const [caps, setCaps] = useState<DeviceCapabilities | null>(null);
  // Instruments the user wants removed. Starts empty for every file: the user must choose.
  const [selected, setSelectedState] = useState<Instrument[]>([]);
  // Instruments the current playback/export result has removed (set only by process()).
  const [applied, setApplied] = useState<Instrument[]>([]);
  const [cachedModels, setCachedModels] = useState<Record<Instrument, boolean> | null>(null);
  // Tempo detection per metronome source (full mix or a stem), cached for the current song.
  const [follow, setFollowState] = useState<FollowState>(INITIAL_FOLLOW);
  const followRef = useRef<FollowState>(INITIAL_FOLLOW);
  // Instrument being separated only so the metronome can follow it (null: none).
  const [metronomeSeparating, setMetronomeSeparating] = useState<Instrument | null>(null);
  // Instrument whose separation for the metronome last failed (cleared by the next attempt or song).
  const [metronomeSeparationFailed, setMetronomeSeparationFailed] = useState<Instrument | null>(null);
  const [grid, setGridState] = useState<BeatGrid | null>(null);
  const [metronome, setMetronomeState] = useState(false);
  const [metronomeVolume, setMetronomeVolumeState] = useState(0.6);
  /** Running detections per source; `song` changes on every import/clear so stale runs are ignored. */
  const tempoJobs = useRef<{ song: number; aborts: Map<FollowSource, AbortController> }>({ song: 0, aborts: new Map() });
  /** The stem set last loaded into the playback engine (load() clears the engine's stems). */
  const engineStems = useRef<StemSet | null>(null);

  const player = useAudioPlayer();
  const processing = useAudioProcessing();
  const exporter = useExport();

  useEffect(() => {
    // localStorage is client-only, so preferences load after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPrefsState(loadPreferences());
    detectCapabilities().then(setCaps).catch(() => {});
  }, []);

  const refreshCachedModels = useCallback(async () => {
    try {
      setCachedModels(await cachedModelSummary());
    } catch {
      setCachedModels(null);
    }
  }, []);
  useEffect(() => {
    // Cache Storage is client-only; the state is set after an await, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshCachedModels();
  }, [refreshCachedModels]);

  /** Aborts every running detection and forgets all cached ones (new song or clear). */
  const stopTempo = useCallback(() => {
    tempoJobs.current.song++;
    for (const a of tempoJobs.current.aborts.values()) a.abort();
    tempoJobs.current.aborts.clear();
    followRef.current = INITIAL_FOLLOW;
    setFollowState(INITIAL_FOLLOW);
  }, []);
  useEffect(() => stopTempo, [stopTempo]);

  const setGrid = useCallback(
    (g: BeatGrid | null) => {
      setGridState(g);
      player.engine?.setBeatGrid(g);
    },
    [player.engine],
  );

  /** Applies a follow-state change, and the grid it switches to (if any). */
  const stepFollow = useCallback(
    (step: FollowStep | FollowState) => {
      const st = "state" in step ? step : { state: step, grid: null };
      followRef.current = st.state;
      setFollowState(st.state);
      if (st.grid) setGrid(st.grid);
    },
    [setGrid],
  );

  /**
   * Detects tempo/beats of one source's audio (the mix, or a stem, downmixed) in a worker. The
   * result is cached for the song; it replaces the grid only when it belongs to the source in use
   * or to the source the user is waiting for.
   */
  const analyseSource = useCallback(
    (source: FollowSource, channels: Float32Array[], sampleRate: number) => {
      const jobs = tempoJobs.current;
      jobs.aborts.get(source)?.abort();
      const song = jobs.song;
      const abort = new AbortController();
      jobs.aborts.set(source, abort);
      stepFollow(analysisStarted(followRef.current, source));
      const live = () => song === tempoJobs.current.song && tempoJobs.current.aborts.get(source) === abort;
      analyzeTempo(channels, sampleRate, abort.signal).then(
        (detected) => {
          if (!live()) return;
          tempoJobs.current.aborts.delete(source);
          // Silence, beatless audio or a sparse stem: no tempo is invented. With no grid at all the
          // metronome controls let the user type or tap one, which creates a manual grid.
          stepFollow(analysisDone(followRef.current, source, detected));
        },
        (e: unknown) => {
          if (!live()) return;
          tempoJobs.current.aborts.delete(source);
          if (e instanceof Error && e.name === "AbortError") stepFollow(analysisCancelled(followRef.current, source));
          else stepFollow(analysisFailed(followRef.current, source, e instanceof Error ? e.message : "Tempo detection failed."));
        },
      );
    },
    [stepFollow],
  );

  /** New song: forget every source's detection and analyse the full mix. */
  const startTempo = useCallback(
    (a: ImportedAudio) => {
      stopTempo();
      setGridState(null);
      analyseSource("mix", a.pcm.channels, a.pcm.sampleRate);
    },
    [stopTempo, analyseSource],
  );

  const onImported = useCallback(
    (a: ImportedAudio) => {
      processing.cancel();
      processing.reset();
      exporter.abort();
      setStem(null);
      setMetronomeSeparating(null);
      setMetronomeSeparationFailed(null);
      setSelectedState([]);
      setApplied([]);
      setAudio(a);
      setModeState("original");
      setLoopRegionState(null);
      // load() clears stems, the loop region and the beat grid, and keeps the loop flag and the
      // metronome on/volume settings.
      player.engine?.load(a.pcm);
      engineStems.current = null;
      player.engine?.setRemoved([]);
      startTempo(a);
    },
    [player.engine, processing, exporter, startTempo],
  );
  const upload = useAudioUpload(onImported);

  const setPrefs = useCallback((p: Partial<Preferences>) => {
    setPrefsState((old) => {
      const next = { ...old, ...p };
      savePreferences(next);
      return next;
    });
  }, []);

  const setRender = useCallback(
    (p: Partial<RenderSettings>) => {
      setRenderState((old) => ({ ...old, ...p }));
      if (p.removalAmount !== undefined) player.engine?.setReduction(p.removalAmount);
      if (p.outputGainDb !== undefined) player.engine?.setOutputGainDb(p.outputGainDb);
      if (p.preserveStereo !== undefined) player.engine?.setPreserveStereo(p.preserveStereo);
    },
    [player.engine],
  );

  const setSelected = useCallback(
    (next: Instrument[]) => {
      // Overlap rule: with "other" selected, guitar/piano (already inside it) are dropped.
      setSelectedState(resolveSelection(next));
      // A finished run's status/error describes the old selection; show the hint for the new one.
      processing.clearStatus();
    },
    [processing],
  );

  /**
   * Removes the selected instruments. Only instruments without a stem at the current quality go
   * to the worker; when every selected stem is already held, the result is applied instantly.
   */
  const process = useCallback(async () => {
    if (!audio) return;
    // Never subtract a part twice: "other" already contains guitar and piano.
    const want = resolveSelection(selected);
    if (want.length === 0) return;
    const quality = prefs.quality;
    const reusable = stem && stem.quality === quality ? stem : null;
    const missing = want.filter((i) => !reusable?.stems[i]);
    let next: StemResult;
    if (missing.length === 0 && reusable) {
      // Applied from held stems: a previous run's error/status no longer applies.
      processing.clearStatus();
      next = reusable;
    } else {
      let outcome: RunOutcome;
      try {
        outcome = await processing.run(audio.pcm, { quality, backend: prefs.backend, instruments: missing });
      } finally {
        // Models are cached part by part as they download, so a failed or cancelled run may still
        // have stored some: refresh the badges and download-size hints whatever the outcome.
        void refreshCachedModels();
      }
      if (outcome.status === "superseded") return;
      if (outcome.status !== "complete") {
        // Keep the instruments this job finished (at its quality) so a retry only runs the
        // missing ones. Playback and `applied` stay as they were. A set at another quality that
        // the player is using is not replaced by a partial one.
        const got = stemInstruments(outcome.partial);
        if (got.length > 0 && (reusable || !stem || applied.length === 0)) {
          setStem({
            stems: { ...(reusable?.stems ?? {}), ...outcome.partial },
            backend: outcome.backend ?? reusable?.backend ?? "wasm",
            elapsedSec: reusable?.elapsedSec ?? 0,
            quality,
          });
          void requestPersistentStorage({ allowPrompt: false });
        }
        return;
      }
      const result = outcome.result;
      // The models are now in Cache Storage: ask the browser to keep them (no prompt from here;
      // Chromium/Safari decide silently). Matters most for installed home-screen apps on iOS.
      void requestPersistentStorage({ allowPrompt: false });
      next = {
        stems: { ...(reusable?.stems ?? {}), ...result.stems },
        backend: result.backend,
        elapsedSec: result.elapsedSec,
        quality,
      };
    }
    // A running export keeps its own copy of the previous stems and finishes normally.
    setStem(next);
    setApplied(want);
    const engine = player.engine;
    if (engine) {
      // The engine mirrors the last stem set it was given; an unchanged set is not reloaded.
      if (engineStems.current !== next.stems) {
        engine.setStems(next.stems, audio.pcm.sampleRate);
        engineStems.current = next.stems;
      }
      engine.setRemoved(want);
      engine.setMode("result");
    }
    setModeState("result");
  }, [audio, selected, stem, applied, prefs.quality, prefs.backend, processing, player.engine, refreshCachedModels]);

  const clear = useCallback(() => {
    processing.cancel();
    processing.reset();
    exporter.abort();
    player.engine?.stop();
    stopTempo();
    setMetronomeSeparating(null);
    setMetronomeSeparationFailed(null);
    setGrid(null);
    setStem(null);
    engineStems.current = null; // the next load() clears the engine's stems
    setSelectedState([]);
    setApplied([]);
    setAudio(null);
    setLoopRegionState(null);
    setLoopState(false);
    player.engine?.setLoop(false, null);
    upload.reset();
  }, [processing, player.engine, upload, exporter, stopTempo, setGrid]);

  const setMode = useCallback((m: MonitorMode) => {
    player.engine?.setMode(m);
    setModeState(player.engine?.mode ?? "original");
  }, [player.engine]);
  const setVolume = useCallback((v: number) => { player.engine?.setVolume(v); setVolumeState(v); }, [player.engine]);
  const setMuted = useCallback((m: boolean) => { player.engine?.setMuted(m); setMutedState(m); }, [player.engine]);
  const setLoop = useCallback((l: boolean) => { player.engine?.setLoop(l); setLoopState(l); }, [player.engine]);
  const setLoopRegion = useCallback((r: [number, number] | null) => {
    player.engine?.setLoop(r ? true : loop, r);
    setLoopRegionState(r);
    if (r) setLoopState(true);
  }, [player.engine, loop]);

  const setMetronome = useCallback((on: boolean) => { player.engine?.setMetronome(on); setMetronomeState(on); }, [player.engine]);
  const setMetronomeVolume = useCallback((v: number) => { player.engine?.setMetronomeVolume(v); setMetronomeVolumeState(v); }, [player.engine]);
  const tempo: TempoStatus = activeStatus(follow);
  const resetGrid = useCallback(() => {
    const t = activeStatus(followRef.current);
    if (t.state === "ready") setGrid(t.detected);
  }, [setGrid]);

  /**
   * Makes the metronome follow `source`. A cached detection switches at once; a separated stem
   * with no detection yet is analysed first (the current grid stays until it is ready). A stem
   * that is not separated is ignored here: see separateForMetronome.
   */
  const setFollowSource = useCallback(
    (source: FollowSource) => {
      if (!audio) return;
      const channels = source === "mix" ? audio.pcm.channels : stem?.stems[source];
      // Without audio only a cached detection can be used (stems replaced by a run at another quality).
      if (!channels?.length && followRef.current.results[source]?.state !== "ready") return;
      stepFollow(selectSource(followRef.current, source));
      if (channels?.length && followRef.current.pending === source && needsAnalysis(followRef.current, source)) analyseSource(source, channels, audio.pcm.sampleRate);
    },
    [audio, stem, stepFollow, analyseSource],
  );

  /**
   * Separates one instrument only so the metronome can follow it: the same separation pipeline and
   * stem set as removal (so removing it later is instant), but nothing is removed from what you
   * hear. It runs at the quality of the stems already held (so they stay one set), else at the
   * chosen quality. Progress and Cancel show in the Song panel like any separation.
   */
  const separateForMetronome = useCallback(
    async (inst: Instrument) => {
      if (!audio || stem?.stems[inst]?.length) return;
      const quality = stem?.quality ?? prefs.quality;
      setMetronomeSeparating(inst);
      setMetronomeSeparationFailed(null);
      let outcome: RunOutcome;
      try {
        outcome = await processing.run(audio.pcm, { quality, backend: prefs.backend, instruments: [inst] });
      } finally {
        void refreshCachedModels();
      }
      if (outcome.status === "superseded") return; // a new song or another run replaced it
      setMetronomeSeparating(null);
      if (outcome.status === "failed") setMetronomeSeparationFailed(inst);
      const got = outcome.status === "complete" ? outcome.result.stems : outcome.partial;
      const channels = got[inst];
      if (!channels?.length) return;
      void requestPersistentStorage({ allowPrompt: false });
      const backend = outcome.status === "complete" ? outcome.result.backend : (outcome.backend ?? "wasm");
      const elapsedSec = outcome.status === "complete" ? outcome.result.elapsedSec : 0;
      setStem((old) =>
        old && old.quality === quality
          ? { ...old, stems: { ...old.stems, ...got }, backend, elapsedSec }
          : old ?? { stems: got, backend, elapsedSec, quality },
      );
      stepFollow(selectSource(followRef.current, inst));
      if (followRef.current.pending === inst && needsAnalysis(followRef.current, inst)) analyseSource(inst, channels, audio.pcm.sampleRate);
    },
    [audio, stem, prefs.quality, prefs.backend, processing, refreshCachedModels, stepFollow, analyseSource],
  );

  return {
    audio, stem, prefs, setPrefs, render, setRender, caps,
    upload, processing, player, exporter, process, clear,
    selected, setSelected, applied, cachedModels, refreshCachedModels,
    tempo, grid, setGrid, resetGrid, follow, setFollowSource, separateForMetronome, metronomeSeparating, metronomeSeparationFailed, metronome, setMetronome, metronomeVolume, setMetronomeVolume,
    mode, setMode, volume, setVolume, muted, setMuted, loop, setLoop, loopRegion, setLoopRegion,
  };
}

export type Studio = ReturnType<typeof useStudioState>;
const Ctx = createContext<Studio | null>(null);

export function StudioProvider({ children }: { children: ReactNode }) {
  const studio = useStudioState();
  const value = useMemo(() => studio, [studio]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStudio(): Studio {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStudio must be used inside <StudioProvider>");
  return s;
}
