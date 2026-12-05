"use client";
/**
 * Holds the studio session (imported audio, drum stem, settings, player) in the root layout so
 * it survives client-side navigation between pages. Audio only ever lives in this tab's memory.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ImportedAudio } from "@/types/audio";
import type { Backend } from "@/types/separation";
import { useAudioUpload } from "@/hooks/useAudioUpload";
import { useAudioProcessing } from "@/hooks/useAudioProcessing";
import { useAudioPlayer } from "@/hooks/useAudioPlayer";
import { useExport } from "@/hooks/useExport";
import { DEFAULT_PREFERENCES, loadPreferences, savePreferences, type Preferences } from "@/lib/settings";
import { DEFAULT_RENDER, type RenderSettings } from "@/lib/audio/audio-reconstruction";
import { detectCapabilities, type DeviceCapabilities } from "@/lib/device";
import { requestPersistentStorage } from "@/lib/pwa";
import type { MonitorMode } from "@/lib/audio/playback-engine";

export interface StemResult {
  drums: Float32Array[];
  backend: Backend;
  elapsedSec: number;
  quality: Preferences["quality"];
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

  const player = useAudioPlayer();
  const processing = useAudioProcessing();
  const exporter = useExport();

  useEffect(() => {
    // localStorage is client-only, so preferences load after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPrefsState(loadPreferences());
    detectCapabilities().then(setCaps).catch(() => {});
  }, []);

  const onImported = useCallback(
    (a: ImportedAudio) => {
      processing.cancel();
      processing.reset();
      exporter.abort();
      setStem(null);
      setAudio(a);
      setModeState("original");
      setLoopRegionState(null);
      player.engine?.load(a.pcm); // load() clears the loop region and keeps the loop flag
    },
    [player.engine, processing, exporter],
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
      if (p.drumReduction !== undefined) player.engine?.setReduction(p.drumReduction);
      if (p.outputGainDb !== undefined) player.engine?.setOutputGainDb(p.outputGainDb);
      if (p.preserveStereo !== undefined) player.engine?.setPreserveStereo(p.preserveStereo);
    },
    [player.engine],
  );

  const removeDrums = useCallback(async () => {
    if (!audio) return;
    const quality = prefs.quality;
    const result = await processing.run(audio.pcm, { quality, backend: prefs.backend, instruments: ["drums"] });
    if (result) {
      // The model is now in Cache Storage: ask the browser to keep it (no prompt from here;
      // Chromium/Safari decide silently). Matters most for installed home-screen apps on iOS.
      void requestPersistentStorage({ allowPrompt: false });
      // A running export keeps its own copy of the previous stem and finishes normally.
      setStem({ ...result, quality });
      player.engine?.setDrums(result.drums, audio.pcm.sampleRate);
      player.engine?.setMode("drumless");
      setModeState("drumless");
    }
  }, [audio, prefs.quality, prefs.backend, processing, player.engine]);

  const clear = useCallback(() => {
    processing.cancel();
    processing.reset();
    exporter.abort();
    player.engine?.stop();
    setStem(null);
    setAudio(null);
    setLoopRegionState(null);
    setLoopState(false);
    player.engine?.setLoop(false, null);
    upload.reset();
  }, [processing, player.engine, upload, exporter]);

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

  return {
    audio, stem, prefs, setPrefs, render, setRender, caps,
    upload, processing, player, exporter, removeDrums, clear,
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
