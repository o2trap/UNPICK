// End-to-end test of the real application in Chromium (Playwright): imports MP3/WAV/FLAC
// fixtures, runs the real HTDemucs model in the browser, exports WAV and MP3, and measures
// separation quality (SDR) against the fixture's true drum-free stem. Also checks error
// handling, cancellation, and that no request leaves the site's own origin.
//
// Usage: npm run build && npm run test:e2e   (set E2E_URL to test an existing deployment)
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = path.resolve(import.meta.dirname, "../..");
const fx = (f) => path.join(root, "tests/fixtures/audio", f);
const PORT = 3123;
const BASE = process.env.E2E_URL ?? `http://localhost:${PORT}`;
const results = [];
const check = (name, ok, info = "") => {
  results.push({ name, ok, info });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? ` — ${info}` : ""}`);
};

function readWav(file) {
  const b = fs.readFileSync(file);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 12, fmt, data;
  while (o + 8 <= b.length) {
    const id = b.toString("ascii", o, o + 4), size = dv.getUint32(o + 4, true);
    if (id === "fmt ") fmt = { format: dv.getUint16(o + 8, true), ch: dv.getUint16(o + 10, true), sr: dv.getUint32(o + 12, true), bits: dv.getUint16(o + 22, true) };
    if (id === "data") data = { o: o + 8, size };
    o += 8 + size + (size & 1);
  }
  const n = data.size / (fmt.ch * fmt.bits / 8);
  const chans = Array.from({ length: fmt.ch }, () => new Float32Array(n));
  let p = data.o;
  for (let i = 0; i < n; i++) for (let c = 0; c < fmt.ch; c++) {
    let v;
    if (fmt.format === 3 || (fmt.format === 0xfffe && fmt.bits === 32)) { v = dv.getFloat32(p, true); p += 4; }
    else if (fmt.bits === 16) { v = dv.getInt16(p, true) / 32768; p += 2; }
    else if (fmt.bits === 24) { let x = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16); if (x & 0x800000) x |= ~0xffffff; v = x / 8388608; p += 3; }
    chans[c][i] = v;
  }
  return { ...fmt, chans, n };
}
function sdr(ref, est) {
  let s = 0, e = 0;
  for (let c = 0; c < ref.length; c++) for (let i = 0; i < ref[c].length; i++) { s += ref[c][i] ** 2; e += (ref[c][i] - est[c][i]) ** 2; }
  return 10 * Math.log10(s / e);
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server did not start");
}

const server = process.env.E2E_URL ? null : spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "start", "-p", String(PORT)], { cwd: root, stdio: "ignore" });
let browser;
try {
  await waitForServer();
  browser = await chromium.launch();
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const origin = new URL(BASE).origin;
  const foreign = [];
  const uploads = [];
  page.on("request", (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) foreign.push(r.url());
    if (r.method() !== "GET" && r.method() !== "HEAD") uploads.push(`${r.method()} ${r.url()}`);
  });
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 300)));
  await page.goto(BASE);
  check("cross-origin isolated (multi-threaded WASM available)", await page.evaluate(() => crossOriginIsolated));
  check("privacy statement shown", await page.getByText("Your music never leaves your device").first().isVisible());

  // --- error handling ---
  for (const [file, re] of [["notes.txt", /Unsupported file type/], ["corrupt.mp3", /could not be decoded|doesn't look like a valid/], ["truncated.wav", /could not be decoded|no audio|corrupted/]]) {
    await page.locator('input[type=file]').setInputFiles(fx(file));
    const alert = page.locator("main [role=alert]").filter({ hasText: re });
    let text = "";
    try {
      await alert.waitFor({ timeout: 15000 });
      text = await alert.innerText();
    } catch {
      text = (await page.locator("main [role=alert]").allInnerTexts()).join(" | ") || (await page.locator("main").innerText()).slice(0, 300);
      await page.screenshot({ path: path.join(root, "tests/e2e/.output/fail.png") });
    }
    check(`rejects ${file} with a friendly error`, re.test(text), text.slice(0, 120));
  }

  const cases = [
    { file: "song-44k-stereo.wav", sr: 44100, ch: 2, truth: "truth-44k-nodrums.wav", minSdr: 15, quality: "Balanced", format: "wav24" },
    { file: "song-44k-stereo.mp3", sr: 44100, ch: 2, truth: "truth-44k-nodrums.wav", minSdr: 10, quality: "Fast", format: "wav16" },
    { file: "song-48k-stereo.flac", sr: 48000, ch: 2, truth: "truth-48k-nodrums.wav", minSdr: 15, quality: "High Quality", format: "wav24" },
    // Band-limited 22 kHz mono is hard for the model: reference PyTorch Demucs scores 10.48 dB on it.
    { file: "song-22k-mono.wav", sr: 22050, ch: 1, truth: "truth-22k-mono-nodrums.wav", minSdr: 9.5, quality: "Fast", format: "mp3" },
  ];
  let first = true;
  for (const c of cases) {
    await page.locator('input[type=file]').first().setInputFiles(fx(c.file));
    await page.getByRole("button", { name: /REMOVE DRUMS/ }).waitFor({ timeout: 30000 });
    const info = await page.locator("dl").first().innerText();
    check(`${c.file}: metadata shows ${c.sr / 1000} kHz / ${c.ch === 1 ? "Mono" : "Stereo"}`, info.includes(`${(c.sr / 1000).toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz`) && info.includes(c.ch === 1 ? "Mono" : "Stereo"), info.replace(/\n/g, " "));
    await page.getByRole("radio", { name: c.quality, exact: true }).click();

    if (first) {
      // Cancellation: start, wait for real progress, cancel, verify UI state, then run for real.
      await page.getByRole("button", { name: /REMOVE DRUMS/ }).click();
      await page.getByText(/Separating drum stem|Analysing audio|Downloading separation model|Loading separation model/).first().waitFor({ timeout: 120000 });
      // Clicks within 500 ms of starting are ignored (double-click guard), so wait like a person would.
      await page.waitForTimeout(800);
      await page.getByRole("button", { name: /CANCEL/ }).click();
      await page.getByText("Cancelled").waitFor({ timeout: 10000 });
      check("cancel stops processing and resets the UI", await page.getByRole("button", { name: /REMOVE DRUMS/ }).isVisible());
      first = false;
    }

    const t0 = Date.now();
    await page.getByRole("button", { name: /REMOVE DRUMS/ }).click();
    let sawEta = false;
    const poll = setInterval(async () => { try { if (await page.getByText(/remaining/).count()) sawEta = true; } catch {} }, 1000);
    await page.getByText(/Complete in/).waitFor({ timeout: 15 * 60000 });
    clearInterval(poll);
    const secs = (Date.now() - t0) / 1000;
    check(`${c.file}: separation completes (${c.quality})`, true, `${secs.toFixed(1)} s for 12 s of audio`);
    if (c.quality === "High Quality") check("ETA shown during separation", sawEta);

    // Player: all three monitor sources become available
    for (const m of ["Original", "Drumless", "Drum stem"]) await page.getByRole("radio", { name: m }).click();
    check(`${c.file}: monitor switching enabled`, (await page.getByRole("radio", { name: "Drum stem" }).getAttribute("aria-checked")) === "true");
    await page.getByRole("radio", { name: "Drumless" }).click();

    // Export
    await page.locator("#exp-format").click();
    await page.getByRole("option", { name: c.format === "mp3" ? "MP3" : c.format === "wav24" ? "WAV · 24-bit" : "WAV · 16-bit" }).click();
    const dlPromise = page.waitForEvent("download", { timeout: 120000 });
    await page.getByRole("button", { name: /^Download/ }).click();
    const dl = await dlPromise;
    const out = path.join(root, "tests/e2e/.output", dl.suggestedFilename());
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await dl.saveAs(out);
    const base = path.basename(c.file).replace(/\.[^.]+$/, "");
    check(`${c.file}: download name`, dl.suggestedFilename() === `${base}-drumless.${c.format === "mp3" ? "mp3" : "wav"}`, dl.suggestedFilename());

    let wavPath = out;
    if (c.format === "mp3") {
      const header = fs.readFileSync(out).subarray(0, 3);
      check(`${c.file}: MP3 export is a valid MP3 stream`, header[0] === 0xff || header.toString() === "ID3");
      wavPath = out + ".wav";
      await new Promise((res, rej) => spawn("ffmpeg", ["-loglevel", "error", "-y", "-i", out, "-ar", String(c.sr), wavPath]).on("exit", (code) => (code === 0 ? res() : rej(new Error("ffmpeg")))));
    }
    const w = readWav(wavPath);
    const truth = readWav(fx(c.truth));
    if (c.format !== "mp3") {
      check(`${c.file}: export keeps sample rate, channels and length`, w.sr === c.sr && w.ch === c.ch && w.n === truth.n && w.bits === (c.format === "wav24" ? 24 : 16), `${w.sr} Hz, ${w.ch} ch, ${w.n} samples, ${w.bits}-bit`);
    }
    const n = Math.min(w.n, truth.n);
    let est = w.chans.map((ch) => ch.subarray(0, n));
    const ref = truth.chans.map((ch) => ch.subarray(0, n));
    if (c.format === "mp3") {
      // MP3 has encoder delay: align by cross-correlation search over ±3000 samples
      let best = 0, bestLag = 0;
      for (let lag = -3000; lag <= 3000; lag += 1) {
        let s = 0;
        for (let i = 20000; i < 60000; i += 7) s += ref[0][i] * (w.chans[0][i + lag] ?? 0);
        if (s > best) { best = s; bestLag = lag; }
      }
      est = w.chans.map((ch) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = ch[i + bestLag] ?? 0; return o; });
    }
    const src = c.file.endsWith(".wav") ? readWav(fx(c.file)) : null;
    const baseline = src && src.sr === truth.sr ? sdr(ref, src.chans.map((ch) => ch.subarray(0, n))) : NaN;
    const score = sdr(ref, est);
    check(`${c.file}: drumless SDR vs true drum-free stem ≥ ${c.minSdr} dB`, score >= c.minSdr, `${score.toFixed(2)} dB (unprocessed mix: ${isNaN(baseline) ? "n/a" : baseline.toFixed(2) + " dB"})`);
  }

  check("no request left the site's origin", foreign.length === 0, foreign.slice(0, 3).join(", "));
  check("no upload requests (only GET/HEAD)", uploads.length === 0, uploads.slice(0, 3).join(", "));

  // Model cache: reload page and confirm the model now loads from Cache Storage
  const cached = await page.evaluate(async () => (await (await caches.open("drumless-models-v1")).keys()).length);
  check("model parts cached in Cache Storage", cached === 2, `${cached} entries`);
} catch (e) {
  check("e2e run", false, e.stack);
} finally {
  await browser?.close();
  server?.kill();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
fs.writeFileSync(path.join(root, "tests/e2e/last-run.json"), JSON.stringify({ date: new Date().toISOString(), results }, null, 2));
process.exit(failed ? 1 : 0);
