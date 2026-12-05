# DRUMLESS

**Browser-based AI drum removal for drummers.** Drop in a song, DRUMLESS separates the drum kit from the mix with a real neural source-separation model running on *your* device, and you play along to the rest of the band.

> Your music never leaves your device. All drum removal and audio processing happens locally in your browser.

- **Real AI separation:** Meta's **HTDemucs v4** fine-tuned *drums* model (MIT), converted to ONNX and run with **ONNX Runtime Web**. It uses **WebGPU** where available and **multi-threaded WebAssembly** otherwise.
- **100% client-side:** no upload endpoints, no server functions, no audio APIs, no analytics. Vercel only serves static files.
- **MP3 / WAV / FLAC in; WAV (16/24-bit, original rate) or MP3 (128–320 kbps) out.**
- **Studio playback:** sample-synced Original / Drumless / Drum-stem monitoring, A/B, loop regions, live drum-reduction slider, keyboard shortcuts.

---

## Quick start

```bash
npm install
npm run dev        # http://localhost:3000
```

```bash
npm test           # unit tests (vitest)
npm run build      # production build
npm run test:e2e   # real-model browser test (needs a build, Playwright Chromium and ffmpeg)
```

Requires Node ≥ 20.9. `predev`/`prebuild` copy the ONNX Runtime and LAME WebAssembly runtimes from `node_modules` into `public/` (`scripts/copy-runtime-assets.mjs`).

## How it works

```
File (local) ──► decode (Web Audio, at the file's own rate) ──► [main thread] import + waveform
                                                                    │ transfer
                                                                    ▼
                          ┌────────────── separation.worker.ts ──────────────┐
                          │ resample → 44.1 kHz stereo (Kaiser sinc)         │
                          │ normalise (Demucs mean/std)                      │
                          │ 7.8 s windows, 10–25 % overlap, optional shifts  │
                          │   STFT (TS) → ONNX HTDemucs → iSTFT (TS) + time   │
                          │ triangular-weight overlap-add                    │
                          │ resample drum stem → original rate               │
                          └──────────────────────────────────────────────────┘
                                                                    │ transfer
drumless = original − reduction × drums  (live in Web Audio, and in export.worker.ts)
```

- The **original audio is never resampled or re-encoded**. Only the drum *estimate* is resampled back to the file's rate before subtraction, so stereo image, phase and duration are preserved exactly.
- Segmenting, centred context padding, the triangular cross-fade and the shift trick reproduce `demucs.apply.apply_model`. Chunk boundaries are click-free, and the output length matches the input to the sample.
- Progress is driven by real work units: model bytes downloaded and segments inferred. The ETA comes from measured per-segment time.

Full details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## The model

| | |
| --- | --- |
| Model | HTDemucs v4, `htdemucs_ft` **drums** specialist (checkpoint `f7e0c4bc-ba3fe64a`) |
| Authors / licence | Rouard, Massa, Défossez — Meta AI · **MIT** |
| Why this model | The best open drum-separation quality (MUSDB18-HQ drums SDR ≈ 10 dB for `htdemucs_ft`). Only one of the four fine-tuned networks is needed because we only want drums. |
| Browser format | ONNX opset 17, float16 weights → float32 compute, **90.4 MB** (2 parts) |
| Verified | ONNX pipeline vs PyTorch Demucs: **86 dB** agreement. In-browser WASM: 55–74 dB. In-browser WebGPU: 72–98 dB vs Python ORT |

The Python Demucs code can't run in a browser, so the network is exported with STFT/iSTFT *outside* the graph. Those are re-implemented in TypeScript and unit-tested against PyTorch to > 100 dB. See [public/models/README.md](public/models/README.md) for the conversion pipeline (`scripts/model/`), checksums and alternative hosting.

### Quality modes

All three modes run the same network; they differ in how much work they do.

| Mode | Overlap | Shifts | Relative time |
| --- | --- | --- | --- |
| Fast | 10 % | 1 | ~0.8× |
| Balanced (Demucs default) | 25 % | 1 | 1× |
| High Quality | 25 % | 2 (time-shift averaging) | ~2× |

## Deploying to Vercel

The app is a fully static Next.js site. There are no API routes, server actions or functions.

1. Push this repository to GitHub (the two model parts are 45 MB and 43 MB, under GitHub's 100 MB hard limit).
2. In Vercel: **Add New… → Project → Import** the repository. Vercel detects Next.js; keep the defaults (`npm ci`, `npm run build`).
3. **Deploy.** No environment variables are required.
4. Open the deployment and check that **Settings → This device** shows *Multi-threaded WebAssembly* ✓. This confirms the COOP/COEP headers from `vercel.json` / `next.config.ts` are active.

CLI alternative:

```bash
npm i -g vercel
vercel          # preview
vercel --prod   # production
```

**Size notes.** The static output is about 140 MB: 90 MB of model plus 45 MB of ONNX Runtime WASM (only one ~15–30 MB variant is downloaded per user). Static assets aren't subject to the serverless function size limit. If you'd rather not serve the model from Vercel, host `public/models/htdemucs-ft-drums-v1/` on any CORS-enabled static host and set `NEXT_PUBLIC_MODEL_BASE_URL` (see the models README). Inference stays local either way.

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_MODEL_BASE_URL` | No | Base URL of the model directory (default `/models`). Must send CORS + `Cross-Origin-Resource-Policy: cross-origin`. |

No secrets are needed.

## Browser compatibility

| Browser | Engine used | Notes |
| --- | --- | --- |
| Chrome / Edge 113+ (desktop) | WebGPU | Fastest. Falls back to WASM automatically if the GPU path fails. |
| Chrome Android 121+ | WebGPU or WASM | Works, but slow; keep the tab in the foreground. |
| Safari 26+ (macOS / iOS) | WebGPU | Safari 17–18: WASM (multi-threaded). iOS memory limits make long songs risky. |
| Firefox 141+ (Windows) | WebGPU | Other platforms: multi-threaded WASM. |
| Any browser without SIMD WebAssembly | — | Not supported (a clear error is shown). |

## Performance (measured)

Measured on this project's CI container (4 vCPU, **no GPU**, Chromium, multi-threaded WASM), 12 s test song:

| Mode | Wall time | Real-time factor |
| --- | --- | --- |
| Fast | 21–23 s | ~1.8× audio length |
| Balanced | 33 s (includes first model load) | ~2.5× |
| High Quality | 57 s | ~4.8× |

A single 7.8 s inference window takes ~9.5 s on that 4-core CPU. On a typical modern laptop with WebGPU, expect much faster than real time. On phones, expect several times slower than real time. Memory: about 1–1.5 GB for a 4-minute song. DRUMLESS warns about long files and refuses tracks over 30 minutes.

## Limitations

- Separation isn't perfect: faint cymbal wash, reverb tails or artefacts on percussive instruments can remain, especially in dense or lo-fi mixes.
- The first run downloads 90 MB (cached afterwards; clearable in Settings). On iPhone, add DRUMLESS to the Home Screen (Share → Add to Home Screen) so the model stays saved with the app; the installed app has its own storage, so it downloads the model once more on first use there. See [docs/PWA.md](docs/PWA.md).
- Surround files are downmixed to stereo on import.
- DRM-protected files and AAC/M4A/OGG aren't supported.

## Privacy

There are no upload endpoints, no fetches with audio, and no analytics. The only stored data is the model weights (Cache Storage) and your preferences (localStorage, no file information). The end-to-end test asserts that no request leaves the site's origin and that no non-GET request is ever made.

## Testing

See [docs/TESTING.md](docs/TESTING.md) for what is covered, the latest results and the manual browser checklist.

## Project structure

```
src/
  app/                 pages: / (studio), /how-it-works, /formats, /settings
  components/          layout, upload, processing, player, export, settings, ui (shadcn)
  hooks/               useAudioUpload, useAudioProcessing, useAudioPlayer, useExport, useKeyboardShortcuts
  lib/dsp/             fft, stft (Demucs-exact), resample
  lib/audio/           decoder, metadata, validation, chunking, reconstruction, loudness, encoder, playback engine
  lib/separation/      model config/loader, drum extractor (overlap-add), ONNX segment runner, engine client
  lib/storage/         model cache (Cache Storage)
  workers/             separation.worker.ts, export.worker.ts
public/models/         ONNX model parts + manifest
scripts/model/         export / fp16 / validate / split / fixture tools
tests/unit, tests/e2e  vitest unit tests, Playwright real-model test
design-system/         UI/UX Pro Max design system (MASTER.md + project overrides)
```

## Credits

- [Demucs / HTDemucs](https://github.com/facebookresearch/demucs): Meta AI, MIT.
- [ONNX Runtime Web](https://onnxruntime.ai): Microsoft, MIT.
- [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) (MIT) with LAME (LGPL).
- UI: Next.js, Tailwind CSS, shadcn/ui, Lucide.
