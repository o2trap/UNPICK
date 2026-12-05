/**
 * Decodes MP3 / WAV / FLAC entirely in the browser with the Web Audio API. The decode context
 * runs at the file's own sample rate so the original audio is not resampled.
 */
import type { ImportedAudio, PcmAudio } from "@/types/audio";
import { AudioImportError, baseName, validateFile } from "./file-validation";
import { parseHeader } from "./audio-metadata";
import { computePeaks, downmixToStereo } from "./audio-buffer-utils";

export async function importAudioFile(file: File, onStatus?: (s: string) => void): Promise<ImportedAudio> {
  onStatus?.("Reading file");
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer(); // local read — nothing is uploaded
  } catch {
    throw new AudioImportError("The file could not be read from your device.", "corrupt");
  }
  // The whole file is already in memory, so header parsing sees past large ID3 tags (cover art).
  const all = new Uint8Array(bytes);
  const format = validateFile(file.name, file.size, all);
  const header = parseHeader(format, all);
  onStatus?.("Decoding audio");
  const decoded = await decodeBytes(bytes, header.sampleRate);
  const sourceChannels = decoded.channels.length;
  // Surround files are folded to stereo (ITU-R BS.775) so every output channel is drum-processed.
  const pcm = sourceChannels > 2 ? { sampleRate: decoded.sampleRate, channels: downmixToStereo(decoded.channels) } : decoded;
  const n = pcm.channels[0]?.length ?? 0;
  if (n === 0) throw new AudioImportError("This file contains no audio.", "empty");
  return {
    info: {
      name: file.name,
      baseName: baseName(file.name),
      sizeBytes: file.size,
      format,
      durationSec: n / pcm.sampleRate,
      sampleRate: pcm.sampleRate,
      channelCount: pcm.channels.length,
      sourceChannelCount: sourceChannels,
      bitDepth: header.bitDepth,
    },
    pcm,
    peaks: computePeaks(pcm.channels, 2400),
  };
}

export async function decodeBytes(bytes: ArrayBuffer, sampleRateHint?: number): Promise<PcmAudio> {
  const OfflineCtx = globalThis.OfflineAudioContext ?? (globalThis as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!OfflineCtx) throw new AudioImportError("This browser does not support the Web Audio API, so it can't decode audio.", "decode");
  const rate = sampleRateHint && sampleRateHint >= 8000 && sampleRateHint <= 384000 ? sampleRateHint : 44100;
  let buffer: AudioBuffer;
  try {
    const ctx = new OfflineCtx(1, 1, rate);
    buffer = await ctx.decodeAudioData(bytes.slice(0));
  } catch {
    try {
      // Some browsers restrict context rates; decode at a standard rate instead.
      const ctx = new OfflineCtx(1, 1, 48000);
      buffer = await ctx.decodeAudioData(bytes.slice(0));
    } catch {
      throw new AudioImportError("This file could not be decoded. It may be corrupted, DRM-protected, or use an encoding your browser doesn't support.", "decode");
    }
  }
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c).slice());
  return { sampleRate: buffer.sampleRate, channels };
}
