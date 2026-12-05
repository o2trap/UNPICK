"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PlaybackEngine, type PlaybackState } from "@/lib/audio/playback-engine";

const EMPTY: PlaybackState = { playing: false, position: 0, duration: 0 };

export function useAudioPlayer() {
  const [engine] = useState(() => (typeof window === "undefined" ? null : new PlaybackEngine()));
  const stateRef = useRef<PlaybackState>(EMPTY);
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!engine) return () => {};
      return engine.subscribe((s) => {
        stateRef.current = s;
        onChange();
      });
    },
    [engine],
  );
  const getSnapshot = useCallback(() => stateRef.current, []);
  const state = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
  useEffect(() => () => void engine?.dispose(), [engine]);
  return { engine, state };
}
