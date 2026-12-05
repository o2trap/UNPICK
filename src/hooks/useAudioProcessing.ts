"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { SeparationEngine, SeparationError, type SeparationResult } from "@/lib/separation/separation-engine";
import type { Backend, ProcessingProgress, SeparationOptions, StemSet } from "@/types/separation";
import type { PcmAudio } from "@/types/audio";

const IDLE: ProcessingProgress = { stage: "idle", fraction: 0, message: "Ready" };
const TERMINAL: readonly ProcessingProgress["stage"][] = ["idle", "complete", "cancelled", "error"];

/** How a run ended. Failed and cancelled runs still carry the stems they finished. */
export type RunOutcome =
  | { status: "complete"; result: SeparationResult }
  | { status: "cancelled" | "failed"; partial: StemSet; backend?: Backend }
  /** A newer run, a reset or a new import replaced this one: its output must be ignored. */
  | { status: "superseded" };

export function useAudioProcessing() {
  const engine = useRef<SeparationEngine | null>(null);
  const [progress, setProgress] = useState<ProcessingProgress>(IDLE);
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null);
  const [hiddenDuringRun, setHiddenDuringRun] = useState(false);
  const running = useRef(false);
  const runId = useRef(0);
  const startedAt = useRef(0);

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

  /**
   * Separates every instrument in `options.instruments` (must be non-empty). Resolves with all
   * stems when the run completes; on failure or cancel with the stems it finished before that;
   * "superseded" when a newer run or a reset replaced it.
   */
  const run = useCallback(async (pcm: PcmAudio, options: SeparationOptions): Promise<RunOutcome> => {
    engine.current ??= new SeparationEngine();
    const id = ++runId.current;
    const current = () => id === runId.current;
    startedAt.current = performance.now();
    setError(null);
    setHiddenDuringRun(false);
    running.current = true;
    setProgress({ stage: "loading-audio", fraction: 0, message: "Loading audio" });
    try {
      const result = await engine.current.separate(pcm.channels, pcm.sampleRate, options, (p) => current() && setProgress(p));
      if (!current()) return { status: "superseded" };
      setProgress({ stage: "complete", fraction: 1, message: `Complete in ${formatDuration(result.elapsedSec)}`, backend: result.backend });
      return { status: "complete", result };
    } catch (e) {
      if (!current()) return { status: "superseded" }; // e.g. a new song was imported
      const partial = e instanceof SeparationError ? e.partial : {};
      const backend = e instanceof SeparationError ? e.partialBackend : undefined;
      if (e instanceof SeparationError && e.code === "cancelled") {
        setProgress({ stage: "cancelled", fraction: 0, message: "Cancelled" });
        return { status: "cancelled", partial, backend };
      }
      const err = e instanceof SeparationError ? { message: e.message, detail: e.detail } : { message: "Unexpected error while processing.", detail: String(e) };
      setError(err);
      setProgress({ stage: "error", fraction: 0, message: err.message });
      return { status: "failed", partial, backend };
    } finally {
      if (current()) running.current = false;
    }
  }, []);

  const cancel = useCallback(() => {
    running.current = false;
    engine.current?.cancel();
  }, []);
  /** Cancel, ignoring accidental double-clicks right after starting. */
  const userCancel = useCallback(() => {
    if (performance.now() - startedAt.current < 500) return;
    cancel();
  }, [cancel]);
  const reset = useCallback(() => {
    runId.current++;
    setProgress(IDLE);
    setError(null);
  }, []);
  /**
   * Clears a finished run's status and error (back to idle) without touching a running job:
   * used when the user changes the selection or the result is applied from cached stems.
   */
  const clearStatus = useCallback(() => {
    if (running.current) return;
    setProgress((p) => (TERMINAL.includes(p.stage) ? IDLE : p));
    setError(null);
  }, []);

  return { progress, error, run, cancel, userCancel, reset, clearStatus, hiddenDuringRun };
}

export function formatDuration(sec: number): string {
  if (sec < 60) return `${Math.max(1, Math.round(sec))} s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m} min ${s.toString().padStart(2, "0")} s`;
}
