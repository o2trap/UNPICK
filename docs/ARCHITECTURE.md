# Architecture

## Phase 1 research summary (model selection)

| Candidate | Licence | Browser feasibility | Drum quality | Decision |
| --- | --- | --- | --- | --- |
| **HTDemucs v4 `htdemucs_ft` drums** (and since v2 of the app: bass, vocals, other — same architecture, same export) | MIT | Exports to ONNX once STFT/iSTFT are moved out of the graph; 42 M params; fp16 weights 90 MB | Best open model (drums SDR ≈ 10 dB on MUSDB18-HQ) | **Chosen** |
| HTDemucs v4 (4-stem, non-fine-tuned) | MIT | Same graph, same size | ~0.5 dB lower on drums | Not needed: we only want drums |
| Open-Unmix UMX-L drums | MIT | Easy ONNX (LSTM on magnitude), 113 MB per target | ~2–3 dB lower; magnitude-only masking loses phase detail | Rejected |
| Third-party "demucs-onnx" uploads on Hugging Face | Unclear / NC | Unknown provenance | — | Rejected: we convert from the official checkpoint and verify its SHA-256 |
| Spleeter 4-stem | MIT | TF→ONNX possible | Clearly lower | Rejected |

Constraints we checked:

- **ONNX ops.** ONNX has no iSTFT, and ORT-Web's WebGPU EP has no STFT/DFT kernels, so both run in TypeScript. The PyTorch fused multi-head-attention fast path has no ONNX symbolic; it is disabled during export.
- **Memory.** The straightforward export peaked at about 2.6 GB per inference in the browser — over iPhone Safari's per-tab limit (~1.5–2 GB), which kills the tab ("A problem repeatedly occurred"). The v2 export (below) peaks at about 1.2 GB with identical output.
- **Speed.** About 9.5 s per 7.8 s window on 4 CPU threads (measured). WebGPU on real GPUs is much faster. Correctness is verified under SwiftShader at 72–98 dB.

## Module map

| Concern | Module |
| --- | --- |
| File validation (magic bytes) | `lib/audio/file-validation.ts` |
| Header metadata (rate/channels/bits) | `lib/audio/audio-metadata.ts` |
| Decoding (Web Audio at native rate, surround → stereo) | `lib/audio/audio-decoder.ts` |
| Preprocessing (resample to 44.1 kHz, stereo) | `lib/dsp/resample.ts`, `workers/separation.worker.ts` |
| STFT/iSTFT (Demucs-exact) | `lib/dsp/stft.ts`, `lib/dsp/fft.ts` |
| Chunking / overlap-add / shifts | `lib/audio/audio-chunking.ts`, `lib/separation/drum-extractor.ts` |
| Model inference (one window) | `lib/separation/onnx-segment.ts` |
| Model download, verify, cache | `lib/separation/model-loader.ts`, `lib/storage/model-cache.ts` |
| Install to home screen (PWA), service worker, persistent storage | `app/manifest.ts`, `public/sw.js`, `lib/pwa.ts`, `components/pwa/*` (see docs/PWA.md) |
| Model per instrument (drums/bass/vocals/other, ~90 MB each) | `lib/separation/model-config.ts` (`STEM_MODELS`) |
| Worker orchestration (selected instruments run one after another, one model in memory), backend choice, GPU→CPU fallback, error classification | `workers/separation.worker.ts` |
| Multi-instrument progress planning and ETA | `lib/separation/worker-protocol.ts` (`JobProgress`) |
| Tempo / beat detection (onset envelopes, tempogram, octave choice, beat tracking, meter + downbeat) | `lib/audio/tempo.ts`, `workers/analysis.worker.ts`, `lib/audio/tempo-analyzer.ts` |
| Metronome (click synthesis, beat grid edits, export mix) | `lib/audio/metronome.ts`; live scheduling in `lib/audio/playback-engine.ts` (`clicksInWindow`) |
| Instrument picker, metronome UI, labels | `components/processing/InstrumentPicker.tsx`, `components/player/MetronomeControls.tsx`, `lib/instrument-labels.ts` |
| Main-thread job control and cancellation | `lib/separation/separation-engine.ts`, `hooks/useAudioProcessing.ts` |
| Reconstruction (subtract Σ removed stems, gain, mono fold, LUFS, fades, peak ceiling, metronome clicks under the ceiling) | `lib/audio/audio-reconstruction.ts`, `lib/audio/loudness.ts` |
| Encoding (WAV 16/24, MP3) | `lib/audio/audio-encoder.ts`, `workers/export.worker.ts`, `hooks/useExport.ts` |
| Synced playback | `lib/audio/playback-engine.ts`, `hooks/useAudioPlayer.ts` |
| Session state (survives navigation): selection, per-quality stem cache, applied result, tempo grid, metronome | `components/studio/StudioProvider.tsx` |

## Low-memory model export (v2) and runtime

- **Export** (`scripts/model/export_onnx.py`): every `nn.MultiheadAttention` is replaced by `HeadwiseMHA`, which computes attention one head at a time with a zero-valued data dependency between heads, so a runtime can't schedule all eight 2688×2688 score matrices at once (220 MB → 28 MB live per layer). The frequency-branch decoder's 3×3 convolutions run in frequency strips (`FreqChunkedConv2d`), which shrinks ONNX Runtime's im2col workspace. The swap is checked against the original module before export.
- **Node order** (`scripts/model/reorder_graph.py`): the node list is rewritten in a greedy memory-aware topological order. ONNX Runtime's sequential executor follows the stored order.
- **Session options** (`workers/separation.worker.ts`): models with `lowMemoryGraph` (all four v2 models) run with `graphOptimizationLevel: "disabled"` — the optimiser would re-fuse and reorder the graph (peak back to ~2.2 GB) and pre-cast the fp16 weights (~180 MB more) — and every session uses `enableCpuMemArena: false`. Peak per inference: 2.6 GB → 1.2 GB; output 75–86 dB vs PyTorch; WASM speed unchanged.
- **Runtime bundle**: the worker imports the CPU-only `ort.wasm.min.mjs` whenever WebGPU won't be used, and always on iOS/iPadOS (WebGPU is skipped there). The WebGPU/JSEP `ort.all.min.mjs` alone can make WebKit's optimising compiler use several GB (onnxruntime issues #26827, #33516). A worker keeps the bundle it loaded first; with the CPU-only one, a later job runs on the CPU.
- **iOS specifics**: one WASM thread, and the model bytes are dropped as soon as the session holds the weights (re-read from Cache Storage if a session has to be rebuilt). The UI warns above 6 minutes and refuses tracks over 12 minutes on iPhone/iPad (`lib/device.ts`).
- **JS side**: the extractor never materialises the normalised or shift-padded signal (each window is normalised as it is cut, the overlap-add accumulates straight into the output), and the native-rate input is not kept once it has been resampled. Results are bit-identical to the straightforward version.

Rebuild: `export_onnx.py` → `fp16_weights.py` → `reorder_graph.py` → `validate.py` → `split_model.mjs` (commands in `public/models/README.md`).

Adding a model means exporting it with the same I/O contract, or adding a new segment runner, plus a `ModelConfig` entry and a model directory. The driver (`extractDrums`, used for every stem) is model-agnostic.

## Instrument selection and the stem cache

- Nothing is preselected. Every import starts with an empty selection, and the process button is disabled until at least one instrument is chosen.
- `StudioProvider.process()` sends only the selected instruments that have no stem yet at the current quality to the worker. Results merge into the per-quality stem set. If every selected stem is already held, the worker is skipped and the result is applied instantly.
- `applied` is what the current playback/export result removes. Changing the selection does not change playback until the user presses the process button again.
- A run at a different quality replaces the stem set. Import and Clear drop it.
- Each model is downloaded only when its instrument is first processed, then kept in Cache Storage. Settings lists the cache status of all four models.

## Tempo and metronome

1. After decoding, `analyzeTempo` mixes the PCM to mono and decimates it to ~5.5 kHz on the main thread (`downmixForTempo`; about 1/16 of a stereo 44.1/48 kHz file, so no full-size copy is made) and posts only that to a short-lived worker running `detectTempoMono`. The pipeline (documented step by step in the header of `lib/audio/tempo.ts`): spectral-flux onset envelopes in several bands; a tempo family from an autocorrelation comb times a Fourier tempogram averaged over 8 s windows; the metrical level (t/2, t or 2t, reported range 40–250 BPM) from a small linear score fitted to human tapping; a dynamic-programming beat tracker whose beats give the final BPM and phase by a least-squares constant grid; the meter (3 or 4 beats per bar); and the downbeat from beat-synchronous chroma (chord and bass changes) and kick/backbeat features with fitted weights. A 4-minute song takes about 0.3–0.5 s. Accuracy is measured with `scripts/tempo/eval.mjs` on GTZAN (1000 clips, human beat annotations; tuned on even clips, reported on the held-out odd clips, also averaged over copies shifted by a few ms with `--offsets`, since real files are not sample-aligned like GTZAN): see `scripts/tempo/README.md`.
2. **No invented tempo.** `detectTempo` returns `null` for empty, silent or < 3 s audio and for audio without a beat (sustained tones, drones, noise, sine sweeps): gated on the 99th percentile of the onset envelope, with a second path for soft music (legato classical) that must also show onset structure that survives smoothing and a spectrum that changes over time. The UI then says no steady beat was found, never shows "Detected", and lets the user type or tap a tempo, which creates a manual grid. The confidence is the prominence of the tempo peaks scaled down for weak transients and for near-ties between octaves or between beat and off-beat, so doubtful cases show Low/Medium.
3. Re-importing or clearing aborts the analysis (stale-token guard). The detected grid and a user-edited copy are kept; ½×/2× (exact, never rounded), typed BPM (an unchanged field never rewrites the exact detected BPM), tap tempo, the 3/4 / 4/4 switch (keeps the BPM and the downbeat of the bar being played; switching straight back restores the previous grid exactly) and downbeat nudges edit the copy, and "Reset" restores the detected one. Tapping along during playback fits BPM *and* beat phase to the taps by least squares (song time from `engine.audiblePosition`, which subtracts the output latency), keeping the downbeat's bar position; tapping while stopped sets only the BPM.
4. **Live:** the playback engine runs a 25 ms look-ahead scheduler (120 ms ahead, 1.6 s while the tab is hidden) that schedules click buffers on a separate gain node, mapped from song time to context time including loops and seeks. The output passes a static soft limiter (WaveShaper: exactly transparent up to 0.9 FS, smooth knee to 1.0), so music plus click is rounded off instead of hard-clipping.
5. **Export:** with "Include metronome" (available only with a grid and a volume above 0%), the clicks are added after the music's fades and peak ceiling, each click turned down only as far as needed to keep music + click under the ceiling (`mixClicksUnderCeiling`). The click never lowers the music's level. "-click" is added to the file name.

## Signal path details

1. **Decode** with `OfflineAudioContext` created at the file's own sample rate (parsed from the header), so the decoder doesn't resample.
2. **Preprocess (worker).** Mono is duplicated to stereo. Then a Kaiser-windowed sinc resampler converts to 44.1 kHz (>70 dB SNR, −90 dB stop band).
3. **Normalise** by the mean/std of the mono reference, as `demucs.separate` does.
4. **Segment** into 343 980-sample windows (stride = (1−overlap)·window). Each window is centred with real neighbouring audio as context (`TensorChunk.padded`).
5. **Infer.** STFT → `mag` (complex-as-channels); ONNX produces `drums_spec` and `drums_wave`; drums = `drums_wave + iSTFT(drums_spec)`.
6. **Overlap-add** with a triangular weight, normalised by the weight sum. High Quality averages two time-shifted passes.
7. **Post-process.** De-normalise, resample each stem to the original rate, trim to the exact length, and average to mono for mono files.
8. **Reconstruct:** `result = original − reduction × Σ removed stems` (`drumless = original − reduction × drums` when only drums are removed). This runs live in Web Audio through two sample-locked buffer sources and gain nodes, and is rendered for export in a worker.
9. **Export.** Track selection (result, removed parts or original), then optional mono fold, then output gain × optional −14 LUFS normalisation (BS.1770-4, measured before fades), then fades, then a peak ceiling at −0.3 dBFS on the music (gain is reduced, never clipped), then optional metronome clicks (faded like the music, each limited to the headroom left under the ceiling). Encoding: WAV with TPDF dither at 16-bit, or MP3 via LAME (resampled to an MPEG-1 rate when needed).

## Threading and memory

- The UI thread only decodes, draws and plays. Inference, resampling, STFT, rendering and encoding all run in workers.
- Audio moves to the worker as **transferred** `ArrayBuffer`s, not copies of copies.
- **Cancel** terminates the worker. That stops inference immediately and frees its memory. The next run starts a new worker, and the model reloads from Cache Storage.
- **Finished stems are never lost.** The worker posts each instrument's stem (transferred) as soon as it is done. If a later instrument fails or the job is cancelled, `SeparationError.partial` carries the finished stems and `StudioProvider.process()` merges them into the stem set at the job's quality (without applying them), so a retry only runs the missing instruments. The model-cache badges and download-size hints are refreshed after every run, whatever its outcome.
- **ETA** = remaining windows × measured window time + remaining download bytes ÷ measured download rate + measured per-instrument load/session overhead × instruments still to load (unknown, so not shown, until each needed quantity has been measured once).
- **Model cache status** (`isModelCached`) uses the network manifest when online, like the loader, and the cached manifest only offline. Storing a manifest whose parts changed deletes the parts it no longer lists.
- Out-of-memory and runtime-init errors also dispose the worker, so the next attempt starts clean.

## Deployment model

- Static Next.js output. `next.config.ts` and `vercel.json` set COOP `same-origin` + COEP `require-corp` (needed for `SharedArrayBuffer` → multi-threaded WASM), correct WASM/MJS MIME types, and immutable caching for the runtimes and model parts.
- ONNX Runtime Web is served from `/ort/` and imported at runtime (`webpackIgnore`/`turbopackIgnore`), so the bundler never touches its WASM glue.
