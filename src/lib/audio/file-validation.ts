import type { SupportedFormat } from "@/types/audio";

export const ACCEPT_ATTR = ".mp3,.wav,.wave,.flac,audio/mpeg,audio/wav,audio/x-wav,audio/flac,audio/x-flac";
export const MAX_FILE_BYTES = 1024 * 1024 * 1024; // hard sanity limit: 1 GB

export class AudioImportError extends Error {
  constructor(message: string, readonly code: "unsupported" | "corrupt" | "too-large" | "decode" | "empty") {
    super(message);
    this.name = "AudioImportError";
  }
}

/** Identify the container from its magic bytes (extensions and MIME types are unreliable). */
export function sniffFormat(head: Uint8Array): SupportedFormat | null {
  const s = (o: number, n: number) => String.fromCharCode(...head.subarray(o, o + n));
  if (head.length >= 12 && s(0, 4) === "RIFF" && s(8, 4) === "WAVE") return "wav";
  if (head.length >= 12 && s(0, 4) === "RF64" && s(8, 4) === "WAVE") return "wav";
  if (head.length >= 4 && s(0, 4) === "fLaC") return "flac";
  if (head.length >= 3 && s(0, 3) === "ID3") {
    // ID3v2 may also precede FLAC data
    if (head.length >= 10) {
      const size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
      const o = 10 + size;
      if (head.length >= o + 4 && String.fromCharCode(...head.subarray(o, o + 4)) === "fLaC") return "flac";
    }
    return "mp3";
  }
  // MPEG audio frame sync: 11 set bits, layer III
  for (let i = 0; i + 1 < Math.min(head.length, 4096); i++) {
    if (head[i] === 0xff && (head[i + 1] & 0xe0) === 0xe0 && ((head[i + 1] >> 1) & 0x3) === 1) return "mp3";
  }
  return null;
}

export function extensionFormat(name: string): SupportedFormat | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "mp3") return "mp3";
  if (ext === "wav" || ext === "wave") return "wav";
  if (ext === "flac") return "flac";
  return null;
}

/** Validate a file before decoding. Returns the detected format or throws a friendly error. */
export function validateFile(name: string, size: number, head: Uint8Array): SupportedFormat {
  if (size === 0) throw new AudioImportError("This file is empty.", "empty");
  if (size > MAX_FILE_BYTES) throw new AudioImportError("This file is larger than 1 GB, which is too big to process in a browser.", "too-large");
  const byExt = extensionFormat(name);
  const sniffed = sniffFormat(head);
  if (!byExt && !sniffed) throw new AudioImportError("Unsupported file type. Please choose an MP3, WAV or FLAC file.", "unsupported");
  if (!sniffed) throw new AudioImportError(`This doesn't look like a valid ${byExt!.toUpperCase()} file. It may be corrupted or use a different format.`, "corrupt");
  return sniffed;
}

export function baseName(name: string): string {
  const i = name.lastIndexOf(".");
  return (i > 0 ? name.slice(0, i) : name).trim() || "track";
}
