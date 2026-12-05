export type SupportedFormat = "mp3" | "wav" | "flac";

/** Planar PCM: one Float32Array per channel, all equal length. */
export interface PcmAudio {
  sampleRate: number;
  channels: Float32Array[];
}

export interface AudioFileInfo {
  name: string;
  /** File name without extension, used for output names. */
  baseName: string;
  sizeBytes: number;
  format: SupportedFormat;
  durationSec: number;
  sampleRate: number;
  channelCount: number;
  /** Channels in the file itself (surround files are downmixed to stereo on import). */
  sourceChannelCount: number;
  /** Bit depth if the container declares one (WAV/FLAC). */
  bitDepth?: number;
}

export interface ImportedAudio {
  info: AudioFileInfo;
  pcm: PcmAudio;
  /** Min/max peaks for waveform rendering. */
  peaks: Float32Array;
}

export type ExportFormat = "wav16" | "wav24" | "mp3";
export type Mp3Bitrate = 128 | 192 | 256 | 320;
