# Testing

## Automated

### Unit tests: `npm test` (vitest, Node)

| Area | What is verified |
| --- | --- |
| FFT / STFT / iSTFT | FFT vs direct DFT. `spec()`/`ispec()` vs **PyTorch HTDemucs `_spec`/`_ispec`** reference vectors (> 100 dB). Round-trip reconstruction. |
| Chunking / overlap-add | Segment plans, centred-context windows, shift offsets. Sample-exact reassembly for Fast, Balanced and High Quality settings. Short inputs. Real per-segment progress counts. **Cancellation** (AbortSignal). Rejection of non-stereo input. |
| Resampler | Identity, length rounding, 1 kHz tone SNR > 70 dB for 48↔44.1, 96→44.1, 22.05→44.1 and 44.1→96 kHz. Anti-aliasing (> 60 dB rejection). |
| Reconstruction | 0/50/100 % **removal amount**, **mono** and **stereo**, result/removed/original tracks, **multi-instrument** subtraction (original − Σ removed stems), metronome clicks mixed before the peak ceiling, stereo-preservation fold, output gain, peak ceiling, fades, LUFS normalisation, BS.1770 meter calibration. |
| Tempo / metronome | `detectTempo` on synthetic tracks at 80–174 BPM (±0.5 BPM, ±15 ms, correct downbeat) at 48/44.1/22.05 kHz, the fixture song (~110 BPM), silence/short/NaN fallbacks, noise → low confidence, speed budget. Click synthesis (peak, fades, no DC), `beatsInRange`, `withBpm`, `shiftDownbeat`, sample-exact `mixClicks` with edge clipping. |
| Playback scheduling | `clicksInWindow`: song→context time mapping, loop wrap-around, no duplicate or late clicks across back-to-back windows. |
| Separation progress | Multi-instrument progress planner (monotonic bar, downloads + windows as work units, GPU→CPU retry), instrument normalisation, ETA. |
| Labels | Instrument ordering, process-button labels, monitor track names, export filename suffixes (`drumless`, `no-bass`, `no-guitar`, `no-guitar-piano`, `drums`, `removed-drums-bass`, `-click`), guitar/piano labels and the piano quality note. |
| Guitar + piano model, overlap rule (`guitar-piano.test.ts`) | Multi-stem model config (guitar and piano share the 6-source model; output names `guitar_*`/`piano_*`; config matches the committed manifests and part limits), `planModelRuns` (one run per model, canonical order), a run for either stem produces both, shared download counted once, progress nouns. Overlap rule: `resolveSelection` (other wins over guitar/piano), `coveredBy`, and that rendering *other + guitar* subtracts the guitar once. `extractStems` with two outputs equals two single-stem runs bit for bit with one inference per window (also with shifts). Memory guard for a two-output run. |
| PWA / model cache | Install-method detection, persistent-storage requests, per-model cache status (guitar and piano share one status). |
| Validation / encoding | Magic-byte sniffing, friendly errors for unsupported/empty/disguised files, WAV and FLAC header parsing, WAV 16/24-bit encoding accuracy and clipping, surround downmix, MP3 output-rate rules, size estimates, preference sanitising. |

### End-to-end: `npm run build && npm run test:e2e` (Playwright + Chromium, real model)

This drives the production build in a real browser with the **real HTDemucs model**. It checks:

- Cross-origin isolation is active, and the privacy statement is shown.
- `notes.txt`, `corrupt.mp3` and `truncated.wav` are rejected with readable errors.
- **PWA:** `/manifest.webmanifest` is JSON with `display: standalone` and every icon loads; `/sw.js` is served with COOP/COEP; the service worker registers and becomes active, and a reload served through it is still cross-origin isolated.
- After each import the instrument picker shows all six instruments with **none selected**, and the process button reads **PICK A PART** and is disabled; selecting *Drums* enables **REMOVE DRUMS**.
- **Tempo:** the WAV fixture (exactly 110 BPM) is detected at 110 ± 1 BPM; the metronome switch and the `C` key each turn the metronome on and off.
- **Metronome export:** the drumless WAV is exported again with *Include metronome* (`-click` suffix, same format/length); the difference between the two files starts on the song's true beat grid (±40 ms) and > 80 % of its energy lies within ±40 ms of beats predicted from the BPM shown in the UI.
- **Stem reuse:** after Drums is processed, selecting Drums + Bass runs only the bass model (progress mentions bass, never drums).
- **Bass only:** the WAV fixture with only *Bass* selected (Fast) exports `<song>-no-bass.wav` with the original rate/length, scored against the true bass-free stem (≥ 12 dB).
- **WAV (44.1 kHz), MP3 (44.1 kHz), FLAC (48 kHz, 24-bit) and mono WAV (22.05 kHz)** fixtures each import with correct metadata and separate in Balanced, Fast, High Quality and Fast mode respectively.
- **Cancel** mid-run resets the UI. An ETA is displayed.
- The Original / Drumless / Drums only monitors switch.
- Each export (WAV 24, WAV 16, MP3) downloads with the right name and keeps sample rate, channel count and exact length.
- **Separation quality:** SDR of the exported drumless track against the fixture's *true* drum-free stem.
- **Privacy:** no request leaves the origin, and no non-GET request is made.
- The drums and bass model parts (and no others) are stored in Cache Storage.

Fixtures (`tests/fixtures/audio/`) are a synthetic, royalty-free song generated by `scripts/model/make_fixture.py` (synth drums + bass + pads + lead) plus its true stems. This makes the quality measurement objective.

#### Latest results

See `tests/e2e/last-run.json` (written by every run). Run on 2026-12-05 (4 vCPU, no GPU, WASM backend): 34 of 34 checks passed.

| Input | Mode | Time (12 s audio) | Drumless SDR | Unprocessed mix SDR |
| --- | --- | --- | --- | --- |
| WAV 44.1 kHz stereo | Balanced | 34 s | **23.0 dB** | 1.2 dB |
| MP3 44.1 kHz stereo | Fast | 21 s | **22.3 dB** | 1.2 dB |
| FLAC 48 kHz 24-bit | High Quality | 68 s | **21.0 dB** | — |
| WAV 22.05 kHz mono → MP3 | Fast | 21 s | **10.5 dB** ¹ | 3.7 dB |

¹ Band-limited 22 kHz mono is outside what the model was trained on. Reference PyTorch Demucs scores 10.48 dB on the same file, so the browser pipeline matches it; the limit is the model, not the port. The MP3 codec alone costs nothing measurable (68.8 dB).

### Model validation (Python, offline)

`scripts/model/validate.py` runs the exact browser pipeline in numpy + onnxruntime and compares it with `demucs.apply.apply_model`: **86.0 dB** agreement, drum-stem SDR 22.05 dB (ONNX) vs 22.05 dB (PyTorch).

Guitar + piano (`htdemucs-6s-v2`, `validate.py … guitar,piano`): 84.0 dB (guitar) and 81.7 dB (piano) agreement with PyTorch on a synthetic fixture with guitar and piano parts, 74 dB on the repo fixture (no guitar or piano, so near-silent stems). The app's TypeScript pipeline (STFT → ONNX Runtime Web WASM in Node → iSTFT, `extractStems` with two outputs) matched the Python ONNX reference at 59 dB (guitar) and 56 dB (piano) on 12 s of that fixture (a one-off check, not part of `npm test`, because it needs the generated reference). The e2e test does not yet run the guitar + piano model.

### Not automated (be aware)

- WebGPU on real GPU hardware. Correctness was verified in Chromium under SwiftShader (72–98 dB vs reference); speed was not measured on real GPUs.
- Safari, Firefox and mobile browsers. Use the manual checklist below.
- Real commercial music. Licensing prevents shipping it as fixtures. In particular, guitar and piano quality on real songs is not measured (Demucs reports the 6-source piano stem as weak).
- The guitar + piano model in the browser end to end (picker → worker → export). Use the manual checklist.

## Manual browser checklist

Run on each target browser (Chrome, Edge, Firefox, Safari desktop; Chrome Android; Safari iOS):

- [ ] Home page loads; header shows Studio / How it works / Formats / Settings and the "LOCAL · NO UPLOAD" status readout.
- [ ] Settings → This device: WebGPU status shown; *Multi-threaded WebAssembly* ✓ on desktop.
- [ ] Drag-and-drop an MP3 → name, size, duration, sample rate and channels are shown.
- [ ] Browse for a FLAC and a WAV → both import.
- [ ] Drop a `.txt` / renamed `.jpg` → friendly error, nothing else changes.
- [ ] After import: the instrument picker shows Drums / Bass / Vocals / Guitar / Piano / Other with **nothing selected** (2 columns at 375 px, 3 on desktop); the button reads PICK A PART and is disabled with one hint under it ("Nothing picked yet."). On parts without a caveat the size badge sits on the name row. Each card shows "90 MB download" (guitar/piano: "60 MB download"), "Cached" or "Ready". Guitar and piano show their quality note.
- [ ] Select Guitar → REMOVE GUITAR; the hint says guitar and piano come from one model and the download is 60 MB. After the run, the Piano card shows "Ready"; selecting Piano instead applies straight away. Monitors read "Without guitar" / "Guitar only"; export names `<song>-no-guitar.wav`, removed parts `<song>-guitar.wav`.
- [ ] Select Guitar + Piano, then Other → Guitar and Piano show "Included in Other" (checked, dashed, cannot be toggled), the button reads REMOVE OTHER and the hint says Other already includes guitar and piano. Deselect Other → Guitar and Piano are unselected and selectable again.
- [ ] Select all → REMOVE ALL PARTS (guitar/piano included in Other).
- [ ] Tempo: "Detecting tempo…" then "Detected N BPM" with a confidence level within a second or two of import; the metronome switch (and `C`) clicks in time while playing, also across seeks and loops; ½×/2×, typed BPM, tap tempo, downbeat ◀/▶ and "Reset to detected" work.
- [ ] Select Drums → REMOVE DRUMS → stages progress (Prepare → Model → Separate → Rebuild), segment counter, ETA, and the backend (WebGPU/WASM) is shown.
- [ ] UI stays responsive during processing (scroll, open menus, play original).
- [ ] CANCEL mid-run → "Cancelled"; REMOVE DRUMS works again; second run uses cached model ("Loading … from cache").
- [ ] Select Drums + Vocals → only the vocals model runs ("Separating vocals"); the drums stem is reused. Then deselect Vocals → REMOVE DRUMS applies straight away with no processing. Playback doesn't change until the button is pressed.
- [ ] Original / Drumless / Drums only (names follow the selection, e.g. "Without drums + vocals") switch with no gap and no position jump; Left/Right arrows move between them inside the group; A/B (button and `B` key).
- [ ] Removal amount slider changes the sound live; 0 % equals the original.
- [ ] Output volume, Keep stereo (off → mono), Loop (`L`), Shift-drag loop region, Mute (`M`), Space, ←/→ all work.
- [ ] Export WAV 16, WAV 24, MP3 320 → files named `<song>-drumless.<ext>`, play correctly in another player, correct length.
- [ ] Export the Removed parts (`<song>-drums.wav`, or `<song>-removed-drums-bass.wav` for several) and the Original (`<song>-original.wav`); "Include metronome" adds the click and `-click` to the name (`<song>-drumless-click.wav`) without clipping.
- [ ] Export with fades + loudness normalisation → audible fades, consistent level, no clipping.
- [ ] Navigate to How it works and back → the song and results are still loaded; playback paused.
- [ ] Switch tabs during processing → returning shows the background-tab notice; processing completes.
- [ ] Settings → Downloaded models lists Drums / Bass / Vocals / Guitar + Piano / Other with size (60 MB for guitar + piano) and cached/not downloaded. Clear on one row removes only that model (the row turns "not downloaded"). Clear all models → "Models on disk" reads "none", the key disappears, the picker shows "90 MB download" again; next run downloads again.
- [ ] Mobile: portrait layout has no horizontal scroll down to 320 px; controls are at least 44 px; the header shows a "Menu" text key (Escape or tapping outside closes it and returns focus to the key); Removal settings are folded behind one summary row; the bottom bar (play, timecode, BPM, click) stays visible and the install banner sits above it; a 3–4 minute song completes (slowly) with the screen on.
- [ ] DevTools → Network during a full run: only same-origin GETs (pages, runtime, model). No uploads.
- [ ] Add to home screen: Chrome/Edge desktop and Android show the install option (or the in-app install prompt); Safari iOS shows the "Share → Add to Home Screen" hint. The installed app opens standalone (no browser UI) with the unpick icon and dark splash.
- [ ] Installed app: Settings → This device still shows *Multi-threaded WebAssembly* ✓ (cross-origin isolation survives the service worker); processing works.
- [ ] Offline: after one visit and one processed song, turn on airplane mode → the app opens, imports a file and removes the drums with the cached model; uncached instruments show a clear error instead of hanging.
- [ ] After a new deployment, reopening the installed app picks up the new version (no stale shell).
