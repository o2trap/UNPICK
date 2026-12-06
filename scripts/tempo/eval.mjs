// Scores the tempo detector on GTZAN (1000 x 30 s clips, 10 genres) against the TempoBeatDownbeat
// human beat/downbeat annotations. Get the data first: bash scripts/tempo/get-data.sh (see README.md).
//
// Usage: node scripts/tempo/eval.mjs [app|<detector.ts>] [dev|test|all] [out.json] [--offsets=0,5,13,26,50]
//   app (default): the app's src/lib/audio/tempo.ts (+ src/lib/dsp/fft.ts), copied to the data folder
//   with the "@/" imports rewritten so Node can run it with native type stripping (Node >= 22.18).
//   dev = even-numbered clips (tune here), test = odd-numbered clips (held out).
// Metrics: Acc1 = BPM within 4% of the annotation; Acc2 = also at x2, x1/2, x3, x1/3; BeatF / DownF =
// F-measure (+-70 ms, beats after 5 s) of the grid's beats / downbeats (the beat map's when the
// detector returns one); none = no tempo returned (counted as wrong); mapped = clips (averaged
// over offsets) whose grid came with a beat map.
// --offsets=<ms,...>: run every clip once per offset, with that many ms of silence prepended (and
// the grid shifted back), and average the metrics over the offsets. Real files are not aligned to
// GTZAN's samples (decoder delay, leading silence), so tune on this. "unstable" = clip-offset
// pairs whose BPM differs by more than 4% from the clip's first offset.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = process.env.TEMPO_DATA || path.join(HERE, ".data");
const REPO = path.resolve(HERE, "../..");
const GENRES = ["blues","classical","country","disco","hiphop","jazz","metal","pop","reggae","rock"];

function readWav(file) {
  const b = fs.readFileSync(file);
  let p = 12, rate = 0, ch = 0, bits = 0, off = -1, len = 0;
  while (p + 8 <= b.length) { const id = b.toString("ascii", p, p + 4), sz = b.readUInt32LE(p + 4);
    if (id === "fmt ") { ch = b.readUInt16LE(p + 10); rate = b.readUInt32LE(p + 12); bits = b.readUInt16LE(p + 22); }
    if (id === "data") { off = p + 8; len = Math.min(sz, b.length - off); break; }
    p += 8 + sz + (sz & 1); }
  if (bits !== 16 || off < 0) throw new Error("bad wav " + file);
  const n = Math.floor(len / 2 / ch);
  const out = Array.from({ length: ch }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) out[c][i] = b.readInt16LE(off + 2 * (i * ch + c)) / 32768;
  return { channels: out, rate, dur: n / rate };
}
function fmeasure(est, ref, tol = 0.07) {
  if (!ref.length && !est.length) return 1;
  if (!ref.length || !est.length) return 0;
  const used = new Uint8Array(ref.length); let hit = 0;
  for (const e of est) { let bi = -1, bd = tol; for (let j = 0; j < ref.length; j++) { const d = Math.abs(ref[j] - e); if (!used[j] && d <= bd) { bd = d; bi = j; } } if (bi >= 0) { used[bi] = 1; hit++; } }
  const p = hit / est.length, r = hit / ref.length; return p + r ? 2 * p * r / (p + r) : 0;
}
// Beats and downbeats in [0, dur), as the app's beatsInRange (src/lib/audio/metronome.ts) plays
// them: from the beat map when the grid has one (constant spacing from its ends outside it),
// otherwise from the constant grid.
function gridBeats(g, dur) {
  const T = 60 / g.bpm, out = [], down = [], bpb = g.beatsPerBar;
  const isDown = (k) => ((k % bpb) + bpb) % bpb === 0;
  if (g.beats && g.beats.length >= 2) {
    const b = g.beats, n = b.length, d = g.downbeatIndex;
    const at = (i) => (i < 0 ? b[0] + i * T : i >= n ? b[n - 1] + (i - n + 1) * T : b[i]);
    for (let i = Math.min(0, Math.ceil(-b[0] / T)); at(i) < dur; i++) { const t = at(i); if (t < 0) continue; out.push(t); if (isDown(i - d)) down.push(t); }
    return { beats: out, downs: down };
  }
  const k0 = Math.ceil((0 - g.firstBeat) / T);
  for (let k = k0; g.firstBeat + k * T < dur; k++) { const t = g.firstBeat + k * T; out.push(t); if (isDown(k)) down.push(t); }
  return { beats: out, downs: down };
}

if (isMainThread) {
  const flags = process.argv.slice(2).filter((a) => a.startsWith("--"));
  let [cand = "app", split = "dev", outJson] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const offArg = flags.find((a) => a.startsWith("--offsets="));
  const offsets = offArg ? offArg.slice(10).split(",").map(Number) : [0];
  if (!fs.existsSync(path.join(ROOT, "ann"))) { console.error(`No data in ${ROOT}: run bash scripts/tempo/get-data.sh first.`); process.exit(1); }
  if (cand === "app") {
    const dir = path.join(ROOT, "build");
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(REPO, "src/lib/dsp/fft.ts"), path.join(dir, "fft.ts"));
    const src = fs.readFileSync(path.join(REPO, "src/lib/audio/tempo.ts"), "utf8")
      .replace('import { FFT } from "@/lib/dsp/fft";', 'import { FFT } from "./fft.ts";')
      .replace('import type { BeatGrid } from "@/types/tempo";', "type BeatGrid = { bpm: number; firstBeat: number; beatsPerBar: number; confidence: number; beats?: number[]; downbeatIndex?: number };");
    fs.writeFileSync(path.join(dir, "tempo.ts"), src);
    cand = path.join(dir, "tempo.ts");
  }
  const items = [];
  GENRES.forEach((g) => { for (let i = 0; i < 100; i++) {
    const idx = GENRES.indexOf(g) * 100 + i;
    if (split === "dev" && i % 2) continue; if (split === "test" && !(i % 2)) continue;
    const n = `gtzan_${g}_${String(i).padStart(5, "0")}`;
    const au = path.join(ROOT, "data/genres", g, `${g}.${String(i).padStart(5, "0")}.wav`);
    if (!fs.existsSync(au) || !fs.existsSync(path.join(ROOT, "ann", n + ".bpm"))) continue;
    items.push({ n, g, au, idx });
  }});
  const N = Math.max(1, os.cpus().length);
  const results = []; let next = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: N }, () => new Promise((res) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { cand: path.resolve(cand), offsets } });
    const feed = () => { if (next >= items.length) { w.terminate(); res(); return; } w.postMessage(items[next++]); };
    w.on("message", (r) => { if (!r.skip) results.push(r); feed(); });
    w.on("error", (e) => { console.error(e); res(); });
    feed();
  })));
  results.sort((a, b) => a.idx - b.idx);
  const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const summarise = (rs) => ({ n: rs.length, acc1: mean(rs.map((r) => r.acc1)), acc2: mean(rs.map((r) => r.acc2)), beatF: mean(rs.map((r) => r.beatF)), downF: mean(rs.map((r) => r.downF)), none: rs.filter((r) => r.bpm == null).length, mapped: rs.reduce((s, r) => s + (r.mapped || 0), 0), unstable: rs.reduce((s, r) => s + (r.unstable || 0), 0), ms: mean(rs.map((r) => r.ms)) });
  const summary = { cand: path.basename(cand), split, ...summarise(results), byGenre: Object.fromEntries(GENRES.map((g) => [g, summarise(results.filter((r) => r.g === g))])), wallSec: (Date.now() - t0) / 1000 };
  const f3 = (x) => x.toFixed(3);
  console.log(`${summary.cand} [${split}${offsets.length > 1 ? " offsets " + offsets.join("/") + " ms" : ""}] n=${summary.n} Acc1=${f3(summary.acc1)} Acc2=${f3(summary.acc2)} BeatF=${f3(summary.beatF)} DownF=${f3(summary.downF)} none=${summary.none} mapped=${summary.mapped.toFixed(0)}${offsets.length > 1 ? " unstable=" + summary.unstable : ""} ${summary.ms.toFixed(0)}ms/clip`);
  for (const g of GENRES) { const s = summary.byGenre[g]; console.log(`  ${g.padEnd(9)} Acc1=${f3(s.acc1)} Acc2=${f3(s.acc2)} BeatF=${f3(s.beatF)} DownF=${f3(s.downF)}`); }
  if (outJson) fs.writeFileSync(outJson, JSON.stringify({ summary, results }, null, 1));
} else {
  const mod = await import(workerData.cand);
  parentPort.on("message", (it) => {
    let au; try { au = readWav(it.au); } catch { parentPort.postMessage({ n: it.n, g: it.g, idx: it.idx, skip: true }); return; }
    const { channels, rate, dur } = au;
    const refBpm = parseFloat(fs.readFileSync(path.join(ROOT, "ann", it.n + ".bpm"), "utf8"));
    let refBeats = [], refDowns = [];
    const bf = path.join(ROOT, "ann", it.n + ".beats");
    if (fs.existsSync(bf)) for (const line of fs.readFileSync(bf, "utf8").split("\n")) { const [t, l] = line.trim().split(/\s+/); if (!t) continue; const tt = parseFloat(t); if (tt < 5) continue; refBeats.push(tt); if (l !== undefined && parseInt(l) === 1) refDowns.push(tt); }
    const runs = workerData.offsets.map((offMs) => {
      const pad = Math.round((offMs / 1000) * rate);
      const ch = pad ? channels.map((c) => { const y = new Float32Array(c.length + pad); y.set(c, pad); return y; }) : channels;
      const t1 = performance.now();
      let g = null; try { g = mod.detectTempo(ch, rate); } catch { g = null; }
      const ms = performance.now() - t1;
      if (g) g = { ...g, firstBeat: g.firstBeat - pad / rate, beats: g.beats?.map((t) => t - pad / rate) };
      const r = { bpm: g ? g.bpm : null, conf: g ? g.confidence : null, mapped: g?.beats ? 1 : 0, ms };
      if (!g) Object.assign(r, { acc1: 0, acc2: 0, beatF: 0, downF: 0 });
      else {
        const ok = (f) => Math.abs(g.bpm - refBpm * f) <= 0.04 * refBpm * f;
        r.acc1 = ok(1) ? 1 : 0; r.acc2 = [1, 2, 0.5, 3, 1 / 3].some(ok) ? 1 : 0;
        const { beats, downs } = gridBeats(g, dur);
        r.beatF = refBeats.length ? fmeasure(beats.filter((t) => t >= 5), refBeats) : 0;
        r.downF = refDowns.length ? fmeasure(downs.filter((t) => t >= 5), refDowns) : 0;
      }
      return r;
    });
    const avg = (k) => runs.reduce((s, x) => s + x[k], 0) / runs.length;
    const b0 = runs[0].bpm;
    const r = { n: it.n, g: it.g, idx: it.idx, ref: refBpm, bpm: b0, conf: runs[0].conf, bpms: runs.map((x) => x.bpm), ms: avg("ms"),
      acc1: avg("acc1"), acc2: avg("acc2"), beatF: avg("beatF"), downF: avg("downF"), mapped: avg("mapped"),
      unstable: runs.slice(1).filter((x) => (x.bpm == null) !== (b0 == null) || (b0 != null && Math.abs(x.bpm / b0 - 1) > 0.04)).length };
    parentPort.postMessage(r);
  });
}
