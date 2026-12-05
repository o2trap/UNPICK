/**
 * Encoders: 16/24-bit PCM WAV (pure TS, TPDF-dithered at 16 bit) and MP3 (LAME compiled to
 * WebAssembly via wasm-media-encoders, MIT). Everything runs locally.
 */
import type { Mp3Bitrate } from "@/types/audio";
import { resample } from "@/lib/dsp/resample";

export function encodeWav(channels: Float32Array[], sampleRate: number, bitDepth: 16 | 24, onProgress?: (f: number) => void): Uint8Array {
  const nch = channels.length;
  const n = channels[0].length;
  const bps = bitDepth / 8;
  const dataBytes = n * nch * bps;
  if (dataBytes + 44 > 0xffffffff) throw new Error("WAV files cannot exceed 4 GB.");
  const buf = new Uint8Array(44 + dataBytes);
  const dv = new DataView(buf.buffer);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) buf[o + i] = s.charCodeAt(i); };
  str(0, "RIFF"); dv.setUint32(4, 36 + dataBytes, true); str(8, "WAVE");
  str(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, nch, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * nch * bps, true);
  dv.setUint16(32, nch * bps, true); dv.setUint16(34, bitDepth, true);
  str(36, "data"); dv.setUint32(40, dataBytes, true);
  let o = 44;
  let seed = 22222;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const progressEvery = Math.max(1, Math.floor(n / 50));
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      const v = channels[c][i];
      if (bitDepth === 16) {
        const d = (rnd() - rnd()); // TPDF dither, ±1 LSB
        const q = Math.max(-32768, Math.min(32767, Math.round(v * 32767 + d)));
        dv.setInt16(o, q, true);
        o += 2;
      } else {
        const q = Math.max(-8388608, Math.min(8388607, Math.round(v * 8388607)));
        buf[o] = q & 0xff; buf[o + 1] = (q >> 8) & 0xff; buf[o + 2] = (q >> 16) & 0xff;
        o += 3;
      }
    }
    if (onProgress && i % progressEvery === 0) onProgress(i / n);
  }
  onProgress?.(1);
  return buf;
}

export const MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000] as const;

/**
 * MPEG-1 Layer III (32/44.1/48 kHz) is the only MP3 flavour that allows 128–320 kbps, so other
 * rates are resampled: up to 44.1/48 kHz below 32 kHz (MPEG-2 caps at 160 kbps), down above 48 kHz.
 */
export function mp3OutputRate(sampleRate: number): (typeof MP3_RATES)[number] {
  if (sampleRate === 32000 || sampleRate === 44100 || sampleRate === 48000) return sampleRate;
  if (sampleRate % 11025 === 0) return 44100;
  return 48000;
}

export async function encodeMp3(
  channels: Float32Array[],
  sampleRate: number,
  bitrate: Mp3Bitrate,
  wasmUrl: string,
  onProgress?: (f: number) => void,
): Promise<Uint8Array> {
  const { createEncoder } = await import("wasm-media-encoders");
  const encoder = await createEncoder("audio/mpeg", wasmUrl);
  const rate = mp3OutputRate(sampleRate);
  let input = channels.slice(0, 2);
  if (rate !== sampleRate) input = resample(input, sampleRate, rate);
  encoder.configure({ channels: input.length as 1 | 2, sampleRate: rate, bitrate });
  const parts: Uint8Array[] = [];
  const block = 1152 * 64;
  const n = input[0].length;
  for (let s = 0; s < n; s += block) {
    const e = Math.min(n, s + block);
    // encode() returns a view into WASM memory: copy before the next call
    parts.push(encoder.encode(input.map((c) => c.subarray(s, e))).slice());
    onProgress?.(e / n);
  }
  parts.push(encoder.finalize().slice());
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function estimateSize(format: "wav16" | "wav24" | "mp3", durationSec: number, sampleRate: number, channels: number, bitrate: Mp3Bitrate): number {
  if (format === "mp3") return Math.round((bitrate * 1000 * durationSec) / 8);
  const bps = format === "wav16" ? 2 : 3;
  return 44 + Math.round(durationSec * sampleRate) * channels * bps;
}
