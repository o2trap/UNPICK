/** Parse sample rate / channels / bit depth from file headers (before decoding). */
import type { SupportedFormat } from "@/types/audio";

export interface HeaderInfo {
  sampleRate?: number;
  channels?: number;
  bitDepth?: number;
}

export function parseHeader(format: SupportedFormat, b: Uint8Array): HeaderInfo {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    if (format === "wav") {
      let o = 12;
      while (o + 8 <= b.length) {
        const id = String.fromCharCode(...b.subarray(o, o + 4));
        const size = dv.getUint32(o + 4, true);
        if (id === "fmt ") {
          return { channels: dv.getUint16(o + 10, true), sampleRate: dv.getUint32(o + 12, true), bitDepth: dv.getUint16(o + 22, true) };
        }
        o += 8 + size + (size & 1);
      }
      return {};
    }
    if (format === "flac") {
      let o = 0;
      if (String.fromCharCode(...b.subarray(0, 3)) === "ID3") {
        o = 10 + (((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f));
      }
      o += 4 + 4; // "fLaC" + metadata block header (STREAMINFO is first)
      const sr = (b[o + 10] << 12) | (b[o + 11] << 4) | (b[o + 12] >> 4);
      const ch = ((b[o + 12] >> 1) & 0x7) + 1;
      const bps = (((b[o + 12] & 1) << 4) | (b[o + 13] >> 4)) + 1;
      return { sampleRate: sr, channels: ch, bitDepth: bps };
    }
    // MP3: first valid frame header
    let o = 0;
    if (String.fromCharCode(...b.subarray(0, 3)) === "ID3") {
      o = 10 + (((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f));
    }
    const rates = [[11025, 12000, 8000], [0, 0, 0], [22050, 24000, 16000], [44100, 48000, 32000]];
    for (let i = o; i + 4 < b.length; i++) {
      if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
      const version = (b[i + 1] >> 3) & 3;
      const layer = (b[i + 1] >> 1) & 3;
      const srIdx = (b[i + 2] >> 2) & 3;
      const brIdx = b[i + 2] >> 4;
      if (version === 1 || layer !== 1 || srIdx === 3 || brIdx === 0 || brIdx === 15) continue;
      const mode = b[i + 3] >> 6;
      return { sampleRate: rates[version][srIdx], channels: mode === 3 ? 1 : 2 };
    }
  } catch {
    /* fall through */
  }
  return {};
}
