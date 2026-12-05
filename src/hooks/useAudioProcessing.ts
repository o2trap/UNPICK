"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { SeparationEngine, SeparationError, type SeparationResult } from "@/lib/separation/separation-engine";
import type { ProcessingProgress, SeparationOptions } from "@/types/separation";
import type { PcmAudio } from "@/types/audio";

const IDLE: ProcessingProgress = { stage: "idle", fraction: 0, message: "Ready" };

export function useAudioProcessing() {
  const engine = useRef<SeparationEngine | null>(null);
  const [progress, setProgress] = useState<ProcessingProgress>(IDLE);
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null);
  const [hiddenDuringRun, setHiddenDuringRun] = useState(false);
  const running = useRef(false);

  useEffect(() => {
    const onVis = () => {
      if (document.hidden && running.current) setHiddenDuringRun(true);
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (running.current) e.preventDefault();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("beforeunload", onUnload);
      engine.current?.dispose();
    };
  }, []);

  const run = useCallback(async (pcm: PcmAudio, options: SeparationOptions): Promise<SeparationResult | null> => {
    engine.current ??= new SeparationEngine();
    setError(null);
    setHiddenDuringRun(false);
    running.current = true;
    setProgress({ stage: "loading-audio", fraction: 0, message: "Loading audio" });
    try {
      const result = await engine.current.separate(pcm.channels, pcm.sampleRate, options, setProgress);
      setProgress({ stage: "complete", fraction: 1, message: `Complete in ${formatDuration(result.elapsedSec)}`, backend: result.backend });
      return result;
    } catch (e) {
      if (e instanceof SeparationError && e.code === "cancelled") {
        setProgress({ stage: "cancelled", fraction: 0, message: "Cancelled" });
      } else {
        const err = e instanceof SeparationError ? { message: e.message, detail: e.detail } : { message: "Unexpected error while processing.", detail: String(e) };
        setError(err);
        setProgress({ stage: "error", fraction: 0, message: err.message });
      }
      return null;
    } finally {
      running.current = false;
    }
  }, []);

  const cancel = useCallback(() => engine.current?.cancel(), []);
  const reset = useCallback(() => {
    setProgress(IDLE);
    setError(null);
  }, []);

  return { progress, error, run, cancel, reset, hiddenDuringRun };
}

export function formatDuration(sec: number): string {
  if (sec < 60) return `${Math.max(1, Math.round(sec))} s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m} min ${s.toString().padStart(2, "0")} s`;
}
