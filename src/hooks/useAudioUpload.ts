"use client";
import { useCallback, useState } from "react";
import { importAudioFile } from "@/lib/audio/audio-decoder";
import { AudioImportError } from "@/lib/audio/file-validation";
import type { ImportedAudio } from "@/types/audio";

export type ImportStatus = { state: "idle" } | { state: "reading"; message: string; fileName: string } | { state: "ready" } | { state: "error"; message: string };

export function useAudioUpload(onImported: (a: ImportedAudio) => void) {
  const [status, setStatus] = useState<ImportStatus>({ state: "idle" });
  const importFile = useCallback(
    async (file: File) => {
      setStatus({ state: "reading", message: "Reading file", fileName: file.name });
      try {
        const audio = await importAudioFile(file, (m) => setStatus({ state: "reading", message: m, fileName: file.name }));
        onImported(audio);
        setStatus({ state: "ready" });
      } catch (e) {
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
  return { status, importFile, reset: () => setStatus({ state: "idle" }) };
}
