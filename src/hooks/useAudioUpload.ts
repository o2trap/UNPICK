"use client";
import { useCallback, useRef, useState } from "react";
import { importAudioFile } from "@/lib/audio/audio-decoder";
import { AudioImportError } from "@/lib/audio/file-validation";
import type { ImportedAudio } from "@/types/audio";

export type ImportStatus = { state: "idle" } | { state: "reading"; message: string; fileName: string } | { state: "ready" } | { state: "error"; message: string };

export function useAudioUpload(onImported: (a: ImportedAudio) => void) {
  const [status, setStatus] = useState<ImportStatus>({ state: "idle" });
  // Each import (and each reset) bumps the token, so a superseded decode never applies its result.
  const token = useRef(0);
  const importFile = useCallback(
    async (file: File) => {
      const t = ++token.current;
      setStatus({ state: "reading", message: "Reading file", fileName: file.name });
      try {
        const audio = await importAudioFile(file, (m) => {
          if (t === token.current) setStatus({ state: "reading", message: m, fileName: file.name });
        });
        if (t !== token.current) return;
        onImported(audio);
        setStatus({ state: "ready" });
      } catch (e) {
        if (t !== token.current) return;
        const message =
          e instanceof AudioImportError
            ? e.message
            : e instanceof RangeError
              ? "This file is too large for the memory available in this browser tab."
              : "This file could not be opened. It may be corrupted or in an unsupported format.";
        setStatus({ state: "error", message });
      }
    },
    [onImported],
  );
  const reset = useCallback(() => {
    token.current++;
    setStatus({ state: "idle" });
  }, []);
  return { status, importFile, reset };
}
