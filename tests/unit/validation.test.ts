import { describe, expect, it } from "vitest";
import { AudioImportError, baseName, sniffFormat, validateFile } from "@/lib/audio/file-validation";
import { parseHeader } from "@/lib/audio/audio-metadata";
import { encodeWav } from "@/lib/audio/audio-encoder";

const bytes = (s: string, pad = 64) => { const b = new Uint8Array(Math.max(pad, s.length)); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; };

describe("file validation", () => {
  it("sniffs containers by magic bytes", () => {
    expect(sniffFormat(bytes("RIFF\0\0\0\0WAVE"))).toBe("wav");
    expect(sniffFormat(bytes("fLaC"))).toBe("flac");
    expect(sniffFormat(bytes("ID3\x04\0\0\0\0\0\0"))).toBe("mp3");
    expect(sniffFormat(new Uint8Array([0xff, 0xfb, 0x90, 0x64]))).toBe("mp3");
    expect(sniffFormat(bytes("OggS"))).toBe(null);
  });
  it("rejects unsupported, empty and disguised files with friendly errors", () => {
    expect(() => validateFile("a.ogg", 100, bytes("OggS"))).toThrow(/Unsupported/);
    expect(() => validateFile("a.mp3", 0, bytes(""))).toThrow(/empty/);
    expect(() => validateFile("song.mp3", 100, bytes("<html>"))).toThrow(AudioImportError);
    expect(() => validateFile("song.mp3", 100, bytes("<html>"))).toThrow(/corrupted/);
  });
  it("trusts content over extension", () => {
    expect(validateFile("mislabelled.mp3", 100, bytes("fLaC"))).toBe("flac");
  });
  it("derives output base names", () => {
    expect(baseName("My Song.final.flac")).toBe("My Song.final");
    expect(baseName(".wav")).toBe(".wav");
  });
});

describe("header parsing + WAV encoder", () => {
  it("round-trips WAV header fields", () => {
    const wav = encodeWav([new Float32Array(100), new Float32Array(100)], 48000, 24);
    expect(validateFile("x.wav", wav.length, wav)).toBe("wav");
    expect(parseHeader("wav", wav)).toEqual({ channels: 2, sampleRate: 48000, bitDepth: 24 });
    expect(wav.length).toBe(44 + 100 * 2 * 3);
  });
  it("encodes 16-bit samples with correct scaling and clipping", () => {
    const wav = encodeWav([Float32Array.from([0, 0.5, -1, 2])], 44100, 16);
    const dv = new DataView(wav.buffer, 44);
    expect(Math.abs(dv.getInt16(2, true) - 16384)).toBeLessThanOrEqual(1);
    expect(dv.getInt16(4, true)).toBeLessThanOrEqual(-32766);
    expect(dv.getInt16(6, true)).toBe(32767);
  });
  it("encodes 24-bit samples exactly", () => {
    const wav = encodeWav([Float32Array.from([0.25])], 44100, 24);
    const v = wav[44] | (wav[45] << 8) | (wav[46] << 16);
    expect(v).toBe(Math.round(0.25 * 8388607));
  });
  it("parses a FLAC STREAMINFO block", () => {
    const b = new Uint8Array(64); b.set([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 34]);
    // sample rate 96000 (20 bits), channels 2 (3 bits: 1), bps 24 (5 bits: 23)
    const sr = 96000, o = 8;
    b[o + 10] = sr >> 12; b[o + 11] = (sr >> 4) & 0xff; b[o + 12] = ((sr & 0xf) << 4) | (1 << 1) | (23 >> 4); b[o + 13] = (23 & 0xf) << 4;
    expect(parseHeader("flac", b)).toEqual({ sampleRate: 96000, channels: 2, bitDepth: 24 });
  });
});
