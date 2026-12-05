# Architecture

## Phase 1 research summary (model selection)

| Candidate | Licence | Browser feasibility | Drum quality | Decision |
| --- | --- | --- | --- | --- |
| **HTDemucs v4 `htdemucs_ft` drums** | MIT | Exports to ONNX once STFT/iSTFT are moved out of the graph; 42 M params; fp16 weights 90 MB | Best open model (drums SDR ≈ 10 dB on MUSDB18-HQ) | **Chosen** |
| HTDemucs v4 (4-stem, non-fine-tuned) | MIT | Same graph, same size | ~0.5 dB lower on drums | Not needed: we only want drums |
| Open-Unmix UMX-L drums | MIT | Easy ONNX (LSTM on magnitude), 113 MB per target | ~2–3 dB lower; magnitude-only masking loses phase detail | Rejected |
| Third-party "demucs-onnx" uploads on Hugging Face | Unclear / NC | Unknown provenance | — | Rejected: we convert from the official checkpoint and verify its SHA-256 |
| Spleeter 4-stem | MIT | TF→ONNX possible | Clearly lower | Rejected |

Constraints we checked:

- **ONNX ops.** ONNX has no iSTFT, and ORT-Web's WebGPU EP has no STFT/DFT kernels, so both run in TypeScript. The PyTorch fused multi-head-attention fast path has no ONNX symbolic; it is disabled during export.
- **Memory.** About 170 MB of float32 weights in RAM, plus activations for one 7.8 s window (a few hundred MB), plus PCM buffers. A 4-minute song peaks around 1–1.5 GB.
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
| Worker orchestration, backend choice, GPU→CPU fallback, error classification | `workers/separation.worker.ts` |
| Main-thread job control and cancellation | `lib/separation/separation-engine.ts`, `hooks/useAudioProcessing.ts` |
| Reconstruction (subtract, gain, mono fold, fades, LUFS, peak ceiling) | `lib/audio/audio-reconstruction.ts`, `lib/audio/loudness.ts` |
| Encoding (WAV 16/24, MP3) | `lib/audio/audio-encoder.ts`, `workers/export.worker.ts`, `hooks/useExport.ts` |
| Synced playback | `lib/audio/playback-engine.ts`, `hooks/useAudioPlayer.ts` |
| Session state (survives navigation) | `components/studio/StudioProvider.tsx` |

Adding a model means exporting it with the same I/O contract, or adding a new segment runner, plus a `ModelConfig` entry and a model directory. The driver (`extractDrums`) is model-agnostic.

## Signal path details

1. **Decode** with `OfflineAudioContext` created at the file's own sample rate (parsed from the header), so the decoder doesn't resample.
2. **Preprocess (worker).** Mono is duplicated to stereo. Then a Kaiser-windowed sinc resampler converts to 44.1 kHz (>70 dB SNR, −90 dB stop band).
3. **Normalise** by the mean/std of the mono reference, as `demucs.separate` does.
4. **Segment** into 343 980-sample windows (stride = (1−overlap)·window). Each window is centred with real neighbouring audio as context (`TensorChunk.padded`).
5. **Infer.** STFT → `mag` (complex-as-channels); ONNX produces `drums_spec` and `drums_wave`; drums = `drums_wave + iSTFT(drums_spec)`.
6. **Overlap-add** with a triangular weight, normalised by the weight sum. High Quality averages two time-shifted passes.
7. **Post-process.** De-normalise, resample the drum stem to the original rate, trim to the exact length, and average to mono for mono files.
8. **Reconstruct:** `drumless = original − reduction × drums`. This runs live in Web Audio through two sample-locked buffer sources and gain nodes, and is rendered for export in a worker.
9. **Export.** Output gain, then optional mono fold, then fades, then optional −14 LUFS normalisation (BS.1770-4), then a peak ceiling at −0.3 dBFS (gain is reduced, never clipped). Encoding: WAV with TPDF dither at 16-bit, or MP3 via LAME (resampled to an MPEG-1 rate when needed).

## Threading and memory

- The UI thread only decodes, draws and plays. Inference, resampling, STFT, rendering and encoding all run in workers.
- Audio moves to the worker as **transferred** `ArrayBuffer`s, not copies of copies.
- **Cancel** terminates the worker. That stops inference immediately and frees its memory. The next run starts a new worker, and the model reloads from Cache Storage.
- Out-of-memory and runtime-init errors also dispose the worker, so the next attempt starts clean.

## Deployment model

- Static Next.js output. `next.config.ts` and `vercel.json` set COOP `same-origin` + COEP `require-corp` (needed for `SharedArrayBuffer` → multi-threaded WASM), correct WASM/MJS MIME types, and immutable caching for the runtimes and model parts.
- ONNX Runtime Web is served from `/ort/` and imported at runtime (`webpackIgnore`/`turbopackIgnore`), so the bundler never touches its WASM glue.
