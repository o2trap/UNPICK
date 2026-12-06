// End-to-end test of the real application in Chromium (Playwright): imports MP3/WAV/FLAC
// fixtures, runs the real HTDemucs model in the browser, exports WAV and MP3, and measures
// separation quality (SDR) against the fixture's true drum-free stem. Also checks error
// handling, cancellation, the instrument picker (nothing preselected, stem reuse, bass-only
// removal), tempo detection + metronome (UI, C key, click export), the PWA manifest and service
// worker, and that no request leaves the site's own origin.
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

// Waits (no fixed sleep) until the element matching `sel` has aria-checked === value.
async function waitChecked(page, sel, value, timeout = 5000) {
  try {
    await page.waitForFunction(([s, v]) => document.querySelector(s)?.getAttribute("aria-checked") === v, [sel, value], { timeout });
    return true;
  } catch {
    return false;
  }
}

// Records every distinct text shown in the Song panel's progress/status line until stopped.
async function startProgressLog(page) {
  await page.evaluate(() => {
    const root = document.querySelector('[aria-labelledby="song-title"]');
    const log = (window.__progressLog = []);
    const rec = () => {
      for (const el of root.querySelectorAll("[role=status]")) {
        const t = el.textContent.trim();
        if (t && log[log.length - 1] !== t) log.push(t);
      }
    };
    window.__progressObs?.disconnect();
    window.__progressObs = new MutationObserver(rec);
    window.__progressObs.observe(root, { subtree: true, childList: true, characterData: true });
  });
}
async function stopProgressLog(page) {
  return page.evaluate(() => {
    window.__progressObs?.disconnect();
    return window.__progressLog ?? [];
  });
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

  // --- PWA (add to home screen) ---
  {
    const res = await fetch(`${BASE}/manifest.webmanifest`);
    let man = null;
    try { man = await res.json(); } catch {}
    check("PWA manifest served as JSON with display: standalone", res.ok && man?.display === "standalone" && !!man?.name && !!man?.start_url, `${res.status} ${res.headers.get("content-type")} display=${man?.display}`);
    check("page links the manifest", (await page.locator('link[rel="manifest"]').count()) > 0);
    const icons = man?.icons ?? [];
    const statuses = await Promise.all(icons.map(async (i) => { try { return (await fetch(new URL(i.src, BASE))).status; } catch { return 0; } }));
    check("manifest icons (192 and 512 px) all load", icons.length > 0 && statuses.every((st) => st === 200) && icons.some((i) => i.sizes === "192x192") && icons.some((i) => i.sizes === "512x512"), icons.map((i, k) => `${i.src} ${statuses[k]}`).join(", "));
    const sw = await fetch(`${BASE}/sw.js`);
    const coop = sw.headers.get("cross-origin-opener-policy"), coep = sw.headers.get("cross-origin-embedder-policy");
    check("/sw.js served with COOP/COEP", sw.status === 200 && coop === "same-origin" && coep === "require-corp", `${sw.status} COOP=${coop} COEP=${coep}`);
    // Registered after window load in production builds; wait on navigator.serviceWorker.ready (bounded).
    const active = await page.evaluate(() => Promise.race([navigator.serviceWorker.ready.then((r) => !!r.active), new Promise((r) => setTimeout(() => r(false), 15000))]));
    const reg = await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()));
    check("service worker registered and active (production build)", active && reg, `registration=${reg} active=${active}`);
    // A reload is served through the service worker: it must keep the isolation headers.
    await page.reload();
    const after = await page.evaluate(() => ({ coi: crossOriginIsolated, controlled: !!navigator.serviceWorker.controller }));
    check("page reloaded under the service worker is still cross-origin isolated", after.coi && after.controlled, `crossOriginIsolated=${after.coi} controlled=${after.controlled}`);
  }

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
    // Bass only (offline validation of the same pipeline: ~18 dB).
    { file: "song-44k-stereo.wav", sr: 44100, ch: 2, truth: "truth-44k-nobass.wav", minSdr: 12, quality: "Fast", format: "wav16", remove: "bass" },
  ];
  // The fixture song is generated at exactly 110 BPM with beats at k·60/110 s (scripts/model/make_fixture.py).
  const FIXTURE_BPM = 110;
  const NAMES = {
    drums: { btn: /REMOVE DRUMS/, card: "Remove drums", processed: "Drumless", removed: "Drums only", suffix: "drumless", what: "drum-free" },
    bass: { btn: /REMOVE BASS/, card: "Remove bass", processed: "Without bass", removed: "Bass only", suffix: "no-bass", what: "bass-free" },
  };
  const download = async () => {
    const dlPromise = page.waitForEvent("download", { timeout: 120000 });
    await page.getByRole("button", { name: /^Download/ }).click();
    const dl = await dlPromise;
    const out = path.join(root, "tests/e2e/.output", dl.suggestedFilename());
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await dl.saveAs(out);
    return { name: dl.suggestedFilename(), out };
  };
  let first = true;
  let bpmShown = NaN;
  for (const c of cases) {
    const remove = c.remove ?? "drums";
    const N = NAMES[remove];
    const label = `${c.file}${remove === "drums" ? "" : ` (${remove} only)`}`;
    await page.locator('input[type=file]').first().setInputFiles(fx(c.file));
    // Nothing is preselected: the process button stays disabled until an instrument is chosen.
    const selectBtn = page.getByRole("button", { name: /SELECT INSTRUMENTS/ });
    await selectBtn.waitFor({ timeout: 30000 });
    check(`${label}: process button disabled until an instrument is selected`, await selectBtn.isDisabled());
    const cards = page.getByRole("checkbox", { name: /^Remove / });
    const states = await cards.evaluateAll((els) => els.map((e) => `${e.getAttribute("aria-label")}=${e.getAttribute("aria-checked")}`));
    check(`${label}: instrument picker shows 6 instruments, none selected`, states.length === 6 && states.every((x) => x.endsWith("=false")), states.join(", "));

    if (first) {
      // Tempo detection runs on import; the fixture is exactly 110 BPM.
      const tempo = page.getByRole("group", { name: "Tempo and metronome" });
      let tempoText = "";
      try {
        await tempo.getByText("Detected", { exact: true }).waitFor({ timeout: 60000 });
        tempoText = await tempo.innerText();
      } catch {
        tempoText = (await tempo.innerText().catch(() => "")) || "tempo controls not found";
      }
      bpmShown = Number(/Detected\s*([\d.]+)\s*BPM/i.exec(tempoText)?.[1]);
      check(`${c.file}: detected tempo ${FIXTURE_BPM} ± 1 BPM`, Math.abs(bpmShown - FIXTURE_BPM) <= 1, `${bpmShown} BPM (${tempoText.replace(/\s+/g, " ").slice(0, 80)})`);

      // Metronome on/off: switch in the player, and the C shortcut.
      const SW = 'button[role="switch"][aria-label="Metronome"]';
      const metro = page.getByRole("switch", { name: "Metronome", exact: true });
      // The switch is disabled until a beat grid exists; don't let a failed detection abort the run.
      if (await metro.isEnabled()) {
        const initiallyOff = (await metro.getAttribute("aria-checked")) === "false";
        await metro.click();
        const onByClick = await waitChecked(page, SW, "true");
        await metro.click();
        const offByClick = await waitChecked(page, SW, "false");
        check("metronome switch toggles on and off", initiallyOff && onByClick && offByClick, `initially off=${initiallyOff}, on=${onByClick}, off=${offByClick}`);
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press("c");
        const onByKey = await waitChecked(page, SW, "true");
        await page.keyboard.press("c");
        const offByKey = await waitChecked(page, SW, "false");
        check("C key toggles the metronome on and off", onByKey && offByKey, `on=${onByKey}, off=${offByKey}`);
      } else {
        check("metronome switch toggles on and off", false, "switch disabled (no beat grid)");
        check("C key toggles the metronome on and off", false, "switch disabled (no beat grid)");
      }
    }

    await page.getByRole("checkbox", { name: N.card }).click();
    await page.getByRole("button", { name: N.btn }).waitFor({ timeout: 5000 });
    check(`${label}: selecting ${remove} enables the process button`, await page.getByRole("button", { name: N.btn }).isEnabled());
    const info = await page.locator("dl").first().innerText();
    check(`${c.file}: metadata shows ${c.sr / 1000} kHz / ${c.ch === 1 ? "Mono" : "Stereo"}`, info.includes(`${(c.sr / 1000).toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz`) && info.includes(c.ch === 1 ? "Mono" : "Stereo"), info.replace(/\n/g, " "));
    await page.getByRole("radio", { name: c.quality, exact: true }).click();

    if (first) {
      // Cancellation: start, wait for real progress, cancel, verify UI state, then run for real.
      await page.getByRole("button", { name: /REMOVE DRUMS/ }).click();
      await page.getByText(/Separating drums|Analysing audio|Downloading drums model|Loading drums model/).first().waitFor({ timeout: 120000 });
      // Clicks within 500 ms of starting are ignored (double-click guard), so wait like a person would.
      await page.waitForTimeout(800);
      await page.getByRole("button", { name: /CANCEL/ }).click();
      await page.getByText("Cancelled").waitFor({ timeout: 10000 });
      check("cancel stops processing and resets the UI", await page.getByRole("button", { name: /REMOVE DRUMS/ }).isVisible());
      first = false;
    }

    const t0 = Date.now();
    await page.getByRole("button", { name: N.btn }).click();
    let sawEta = false;
    const poll = setInterval(async () => { try { if (await page.getByText(/remaining/).count()) sawEta = true; } catch {} }, 1000);
    await page.getByText(/Complete in/).waitFor({ timeout: 15 * 60000 });
    clearInterval(poll);
    const secs = (Date.now() - t0) / 1000;
    check(`${label}: separation completes (${c.quality})`, true, `${secs.toFixed(1)} s for 12 s of audio`);
    if (c.quality === "High Quality") check("ETA shown during separation", sawEta);

    // Player: all three monitor sources become available
    for (const m of ["Original", N.processed, N.removed]) await page.getByRole("radio", { name: m, exact: true }).click();
    check(`${label}: monitor switching enabled`, (await page.getByRole("radio", { name: N.removed, exact: true }).getAttribute("aria-checked")) === "true");
    await page.getByRole("radio", { name: N.processed, exact: true }).click();

    // Export the result track (the mix without the removed instrument)
    await page.locator("#exp-source").click();
    await page.getByRole("option", { name: N.processed, exact: true }).click();
    await page.locator("#exp-format").click();
    await page.getByRole("option", { name: c.format === "mp3" ? "MP3" : c.format === "wav24" ? "WAV · 24-bit" : "WAV · 16-bit" }).click();
    const { name: dlName, out } = await download();
    const base = path.basename(c.file).replace(/\.[^.]+$/, "");
    check(`${label}: download name`, dlName === `${base}-${N.suffix}.${c.format === "mp3" ? "mp3" : "wav"}`, dlName);

    let wavPath = out;
    if (c.format === "mp3") {
      const header = fs.readFileSync(out).subarray(0, 3);
      check(`${label}: MP3 export is a valid MP3 stream`, header[0] === 0xff || header.toString() === "ID3");
      wavPath = out + ".wav";
      await new Promise((res, rej) => spawn("ffmpeg", ["-loglevel", "error", "-y", "-i", out, "-ar", String(c.sr), wavPath]).on("exit", (code) => (code === 0 ? res() : rej(new Error("ffmpeg")))));
    }
    const w = readWav(wavPath);
    const truth = readWav(fx(c.truth));
    if (c.format !== "mp3") {
      check(`${label}: export keeps sample rate, channels and length`, w.sr === c.sr && w.ch === c.ch && w.n === truth.n && w.bits === (c.format === "wav24" ? 24 : 16), `${w.sr} Hz, ${w.ch} ch, ${w.n} samples, ${w.bits}-bit`);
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
    check(`${label}: ${N.suffix} SDR vs true ${N.what} stem ≥ ${c.minSdr} dB`, score >= c.minSdr, `${score.toFixed(2)} dB (unprocessed mix: ${isNaN(baseline) ? "n/a" : baseline.toFixed(2) + " dB"})`);

    if (c === cases[0]) {
      // --- Metronome export: same track again with "Include metronome"; the difference must be clicks on the beat grid.
      const clickSw = page.getByRole("switch", { name: "Include metronome" });
      if (await clickSw.isEnabled()) {
        await clickSw.click();
        check("Include metronome switch turns on", await waitChecked(page, "#exp-click", "true"));
        const withClick = await download();
        check(`${c.file}: metronome export name has -click suffix`, withClick.name === `${base}-${N.suffix}-click.wav`, withClick.name);
        const wc = readWav(withClick.out);
        check(`${c.file}: metronome export keeps format and length`, wc.sr === w.sr && wc.ch === w.ch && wc.n === w.n && wc.bits === w.bits, `${wc.sr} Hz, ${wc.ch} ch, ${wc.n} samples, ${wc.bits}-bit`);
        const len = Math.min(wc.n, w.n);
        const d = new Float32Array(len);
        for (let i = 0; i < len; i++) for (let ch = 0; ch < w.ch; ch++) d[i] += (wc.chans[ch][i] - w.chans[ch][i]) ** 2;
        let peak = 0, total = 0;
        for (let i = 0; i < len; i++) { total += d[i]; if (d[i] > peak) peak = d[i]; }
        // The first click is the grid's first beat; predict the rest from the BPM shown in the UI.
        let firstIdx = -1;
        for (let i = 0; i < len; i++) if (d[i] > 0.01 * peak) { firstIdx = i; break; }
        const sr = w.sr, period = 60 / (Number.isFinite(bpmShown) ? bpmShown : FIXTURE_BPM), tol = 0.04;
        const t0c = firstIdx / sr;
        const fixturePhase = Math.abs(t0c / (60 / FIXTURE_BPM) - Math.round(t0c / (60 / FIXTURE_BPM))) * (60 / FIXTURE_BPM);
        let near = 0;
        const beats = Math.floor((len / sr - t0c) / period) + 1;
        const perBeat = new Float64Array(beats);
        for (let i = firstIdx; i >= 0 && i < len; i++) {
          const k = Math.round((i / sr - t0c) / period);
          if (Math.abs(i / sr - (t0c + k * period)) <= tol) { near += d[i]; if (k < beats) perBeat[k] += d[i]; }
        }
        const frac = total > 0 ? near / total : 0;
        const audibleBeats = [...perBeat].filter((e) => e > 0.01 * (near / beats)).length;
        check(`${c.file}: metronome clicks present (difference signal not silent)`, firstIdx >= 0 && Number.isFinite(bpmShown) && peak > 1e-6, `peak² ${peak.toExponential(2)}, first click at ${t0c.toFixed(3)} s`);
        check(`${c.file}: first click on the song's beat grid (±40 ms)`, firstIdx >= 0 && fixturePhase <= tol, `${(fixturePhase * 1000).toFixed(1)} ms from nearest true beat`);
        check(`${c.file}: >80% of click energy within ±40 ms of beats at ${bpmShown} BPM`, frac > 0.8 && audibleBeats >= 0.9 * beats, `${(frac * 100).toFixed(1)}% of energy, clicks on ${audibleBeats}/${beats} predicted beats`);
        await clickSw.click();
        check("Include metronome switch turns off again", await waitChecked(page, "#exp-click", "false"));
      } else {
        check("Include metronome switch turns on", false, "switch disabled (no beat grid or volume 0)");
      }

      // --- Stem reuse: Drums is held; adding Bass must run only the bass model.
      const drumsCard = page.getByRole("checkbox", { name: "Remove drums" });
      check(`${c.file}: drums card shows Ready after processing`, (await drumsCard.innerText()).includes("Ready"), (await drumsCard.innerText()).replace(/\s+/g, " "));
      await page.getByRole("checkbox", { name: "Remove bass" }).click();
      const both = page.getByRole("button", { name: /REMOVE DRUMS \+ BASS/ });
      await both.waitFor({ timeout: 5000 });
      await startProgressLog(page);
      await both.click();
      await page.getByText(/Complete in/).waitFor({ timeout: 15 * 60000 });
      const log = await stopProgressLog(page);
      const running = log.filter((m) => !/^Complete in/.test(m));
      check(`${c.file}: Drums + Bass after Drums processes only bass`, running.some((m) => /Separating bass/.test(m)) && !running.some((m) => /drums|of 2 instruments/i.test(m)), running.filter((m, k) => k < 3 || /drums|of 2/i.test(m)).join(" | ").slice(0, 200));
      check(`${c.file}: player now offers "Without drums + bass"`, await page.getByRole("radio", { name: "Without drums + bass", exact: true }).isEnabled());
    }
  }

  check("no request left the site's origin", foreign.length === 0, foreign.slice(0, 3).join(", "));
  check("no upload requests (only GET/HEAD)", uploads.length === 0, uploads.slice(0, 3).join(", "));

  // Model cache: the drums and bass models (and nothing else) are now in Cache Storage
  const keys = await page.evaluate(async () => (await (await caches.open("drumless-models-v1")).keys()).map((r) => new URL(r.url).pathname));
  const parts = (inst) => keys.filter((k) => new RegExp(`/htdemucs-ft-${inst}-v\\d+/part-`).test(k)).length;
  check("model parts cached in Cache Storage (drums + bass only)", parts("drums") >= 2 && parts("bass") >= 2 && parts("vocals") === 0 && parts("other") === 0, `drums ${parts("drums")}, bass ${parts("bass")}, vocals ${parts("vocals")}, other ${parts("other")} parts; ${keys.length} entries`);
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
