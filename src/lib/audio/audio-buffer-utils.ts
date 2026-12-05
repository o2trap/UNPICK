/** Min/max peak pairs for waveform drawing: [min0, max0, min1, max1, ...] over a mono fold-down. */
export function computePeaks(channels: Float32Array[], buckets: number): Float32Array {
  const n = channels[0]?.length ?? 0;
  const peaks = new Float32Array(buckets * 2);
  if (n === 0) return peaks;
  const per = n / buckets;
  const k = 1 / channels.length;
  for (let b = 0; b < buckets; b++) {
    const s = Math.floor(b * per);
    const e = Math.max(s + 1, Math.floor((b + 1) * per));
    let mn = Infinity, mx = -Infinity;
    for (let i = s; i < e && i < n; i++) {
      let v = 0;
      for (const ch of channels) v += ch[i];
      v *= k;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    peaks[2 * b] = mn === Infinity ? 0 : mn;
    peaks[2 * b + 1] = mx === -Infinity ? 0 : mx;
  }
  return peaks;
}

/** original - amount * drums, per channel (the core "drumless = mix - drum stem" step). */
export function subtractStem(original: Float32Array[], stem: Float32Array[], amount: number): Float32Array[] {
  return original.map((ch, c) => {
    const s = stem[c] ?? stem[0];
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) out[i] = ch[i] - amount * s[i];
    return out;
  });
}

/**
 * Σ stems[id] over `instruments` (missing stems skipped), with `channels` output channels (mono
 * stems are broadcast). Returns null when none of the instruments has a stem, or a single stem
 * as-is (no copy) when only one contributes. Used for the "removed" waveform/peaks.
 */
export function sumStems(stems: Partial<Record<string, Float32Array[]>>, instruments: readonly string[], channels: number): Float32Array[] | null {
  const parts = [...new Set(instruments)].map((id) => stems[id]).filter((s): s is Float32Array[] => !!s && s.length > 0);
  if (!parts.length) return null;
  if (parts.length === 1 && parts[0].length >= channels) return parts[0];
  const n = parts[0][0].length;
  return Array.from({ length: Math.max(1, channels) }, (_, c) => {
    const out = new Float32Array(n);
    for (const p of parts) {
      const d = p[c] ?? p[0];
      const m = Math.min(n, d.length);
      for (let i = 0; i < m; i++) out[i] += d[i];
    }
    return out;
  });
}

export function peakOf(channels: Float32Array[]): number {
  let p = 0;
  for (const ch of channels) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > p) p = a; }
  return p;
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Peaks of (a·original + b·stem) folded to mono, without allocating the mixed signal. */
export function computeMixPeaks(original: Float32Array[], stem: Float32Array[], a: number, b: number, buckets: number): Float32Array {
  const n = original[0]?.length ?? 0;
  const peaks = new Float32Array(buckets * 2);
  if (n === 0) return peaks;
  const per = n / buckets;
  const nc = original.length;
  const k = 1 / nc;
  for (let bk = 0; bk < buckets; bk++) {
    const s = Math.floor(bk * per);
    const e = Math.min(n, Math.max(s + 1, Math.floor((bk + 1) * per)));
    let mn = Infinity, mx = -Infinity;
    for (let i = s; i < e; i++) {
      let v = 0;
      for (let c = 0; c < nc; c++) v += a * original[c][i] + b * (stem[c] ?? stem[0])[i];
      v *= k;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    peaks[2 * bk] = mn === Infinity ? 0 : mn;
    peaks[2 * bk + 1] = mx === -Infinity ? 0 : mx;
  }
  return peaks;
}

/**
 * ITU-R BS.775 downmix of a multichannel layout (WAV/FLAC channel order) to stereo,
 * scaled so the result cannot clip harder than the loudest input channel group.
 */
export function downmixToStereo(ch: Float32Array[]): Float32Array[] {
  if (ch.length <= 2) return ch;
  const n = ch[0].length;
  const L = new Float32Array(n), R = new Float32Array(n);
  // Layout by channel count: 3 = L R C; 4 = L R Ls Rs; 5 = L R C Ls Rs; 6+ = L R C LFE Ls Rs + extras.
  // The LFE channel is omitted, as BS.775 recommends.
  const k = ch.length;
  const c = k === 4 ? undefined : ch[2];
  const ls = k === 4 ? ch[2] : k === 5 ? ch[3] : ch[4];
  const rs = k === 4 ? ch[3] : k === 5 ? ch[4] : ch[5];
  const extra = ch.slice(6);
  const g = 1 / (1 + Math.SQRT1_2 * (c ? 1 : 0) + Math.SQRT1_2 * (ls ? 1 : 0) + 0.5 * Math.ceil(extra.length / 2));
  for (let i = 0; i < n; i++) {
    let l = ch[0][i], r = ch[1][i];
    if (c) { l += Math.SQRT1_2 * c[i]; r += Math.SQRT1_2 * c[i]; }
    if (ls) l += Math.SQRT1_2 * ls[i];
    if (rs) r += Math.SQRT1_2 * rs[i];
    for (let e = 0; e < extra.length; e++) { if (e % 2) r += 0.5 * extra[e][i]; else l += 0.5 * extra[e][i]; }
    L[i] = l * g; R[i] = r * g;
  }
  return [L, R];
}
