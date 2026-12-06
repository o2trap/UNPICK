# unpick

_Formerly DRUMLESS. Internal storage keys (`drumless-models-v1`, `drumless:prefs:v1`, `drumless:install-dismissed`, `drumless-shell-*`) keep the old name on purpose, so existing users keep their downloaded models and preferences. The result track is still called "Drumless" (`song-drumless.wav`) because it describes the drum-free mix._

**Take a part out of a song and play it yourself.** Drop in a song, pick what to take out (drums, bass, vocals, guitar, piano or everything else), and unpick separates it from the mix with source-separation models that run on your device. It also finds the tempo and gives you a click that follows it, so you can play along with the rest of the band.

> Your music never leaves your device. All drum removal and audio processing happens locally in your browser.

- **Separation:** Meta's four **HTDemucs v4** fine-tuned models (*drums*, *bass*, *vocals*, *other*) plus the 6-source HTDemucs for *guitar* and *piano* (all MIT), converted to ONNX and run with **ONNX Runtime Web**. It uses **WebGPU** where available and **multi-threaded WebAssembly** otherwise.
- **Parts picker:** nothing is preselected (the main key reads PICK A PART); you choose one or more of drums, bass, vocals, guitar, piano and other before processing. Each model is downloaded only the first time it is needed, then cached: ~90 MB for each of drums, bass, vocals and other; guitar and piano share one 60 MB model that separates both in one pass (removing either also prepares the other). Stems already separated for the current song are reused, so changing the selection re-applies straight away when no new model needs to run.
- **Guitar only / piano only:** remove just the guitar or just the piano and keep the other keys, synths and pads. Honest caveat: these come from Demucs' experimental 6-source model. Guitar is moderate, and **piano is noticeably weaker**, with bleed and artefacts (the picker says so). *Other* already contains guitar and piano, so with *Other* selected they show as "Included in Other" and are never subtracted twice.
- **BPM detection + metronome:** tempo, beat phase, meter (3/4 or 4/4) and downbeat are detected from the decoded audio in a worker. On 500 held-out real song clips with human beat annotations it gets the BPM right 75% of the time (94% allowing double/half tempo) and lines up with the beats 82% of the time, averaged over small time shifts of the audio (see [scripts/tempo](scripts/tempo/README.md)). Listen with or without the click (`C`), edit the BPM (type, ½×/2×, tap tempo), switch 3/4 / 4/4, nudge the downbeat, and export with or without the metronome.
- **100% client-side:** no upload endpoints, no server functions, no audio APIs, no analytics. Vercel only serves static files.
- **MP3 / WAV / FLAC in; WAV (16/24-bit, original rate) or MP3 (128–320 kbps) out.**
- **Studio playback:** sample-synced Original / result / removed-parts monitoring (named after what you removed, e.g. *Drumless* / *Drums only*), A/B, loop regions, live removal-amount slider, keyboard shortcuts.
- **Installable (PWA):** add to the iPhone Home Screen so the models stay saved with the app. See [docs/PWA.md](docs/PWA.md).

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
                          │ resample each stem → original rate               │
                          │ (repeated per model, one at a time: drums → bass │
                          │  → vocals → guitar+piano (one run, two stems) →  │
                          │  other)                                          │
                          └──────────────────────────────────────────────────┘
                                                                    │ transfer
result = original − reduction × Σ removed stems  (live in Web Audio, and in export.worker.ts)

decoded PCM ──► analysis.worker.ts: onset envelopes → tempogram → octave choice → beat tracking → meter + downbeat
            ──► metronome clicks scheduled in Web Audio (live) / mixed into the export (optional)
```

- The **original audio is never resampled or re-encoded**. Only the stem *estimates* are resampled back to the file's rate before subtraction, so stereo image, phase and duration are preserved exactly.
- Segmenting, centred context padding, the triangular cross-fade and the shift trick reproduce `demucs.apply.apply_model`. Chunk boundaries are click-free, and the output length matches the input to the sample.
- Removing *other* together with guitar/piano is resolved first (`resolveSelection`): *other* already contains them, so they are not subtracted again.
- Progress is driven by real work units across all model runs: model bytes downloaded and segments inferred (guitar + piano count as one run). The ETA comes from measured per-segment time and download speed.

Full details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## The models

| | |
| --- | --- |
| Models | HTDemucs v4, the four `htdemucs_ft` specialists: **drums** (`f7e0c4bc-ba3fe64a`), **bass** (`d12395a8-e57c48e6`), **vocals** (`04573f0d-f3cf25b2`), **other** (`92cfc3b6-ef3bcb9c`); plus `htdemucs_6s` (`5c90dfd2-34c22ccb`), exported with only its **guitar** and **piano** outputs (one network, both stems in one run) |
| Authors / licence | Rouard, Massa, Défossez — Meta AI · **MIT** (all five) |
| Why these models | The best open separation quality (MUSDB18-HQ drums SDR ≈ 10 dB for `htdemucs_ft`). Each specialist is a separate network, so only the instruments you select are downloaded and run. |
| Browser format | ONNX opset 17, float16 weights → float32 compute, **≈ 90.7 MB each** for the ft models and **60.2 MB** for guitar + piano (2 parts each), identical inputs (`mix`/`mag` → `<instrument>_spec`/`<instrument>_wave`; the 6-source model outputs `guitar_*` and `piano_*`). Low-memory export (v2): head-wise attention + memory-aware node order, run with graph optimisation disabled — about 1.2 GB peak per inference instead of 2.6 GB, so it fits iPhone Safari |
| Verified | Drums ONNX pipeline vs PyTorch Demucs: **86 dB** agreement; guitar 84 dB, piano 82 dB (synthetic fixture). In-browser WASM: 55–74 dB. In-browser WebGPU: 72–98 dB vs Python ORT |
| Quality caveat | The Demucs authors describe `htdemucs_6s` as experimental: its piano source is weak (bleed, artefacts), guitar is moderate. The figures above only show the export is faithful to PyTorch; they say nothing about real songs. |

### Models and download sizes

| Directory | Removes | Size |
| --- | --- | --- |
| `htdemucs-ft-drums-v2/` | drums | 90.7 MB |
| `htdemucs-ft-bass-v2/` | bass | 90.7 MB |
| `htdemucs-ft-vocals-v2/` | vocals | 90.7 MB |
| `htdemucs-6s-v2/` | guitar + piano (one network) | 60.2 MB |
| `htdemucs-ft-other-v2/` | other (includes guitar and piano) | 90.7 MB |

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

1. Push this repository to GitHub (each model part is at most 45 MB, under GitHub's 100 MB hard limit).
2. In Vercel: **Add New… → Project → Import** the repository. Vercel detects Next.js; keep the defaults (`npm ci`, `npm run build`).
3. **Deploy.** No environment variables are required.
4. Open the deployment and check that **Settings → This device** shows *Multi-threaded WebAssembly* ✓. This confirms the COOP/COEP headers from `vercel.json` / `next.config.ts` are active.

CLI alternative:

```bash
npm i -g vercel
vercel          # preview
vercel --prod   # production
```

**Size notes.** The static output is about 470 MB: 4 × 90 MB + 60 MB of models plus 45 MB of ONNX Runtime WASM. Users download only the models they select and one ~15–30 MB runtime variant. Static assets aren't subject to the serverless function size limit. If you'd rather not serve the model from Vercel, host the `public/models/htdemucs-ft-*-v2/` and `htdemucs-6s-v2/` directories on any CORS-enabled static host and set `NEXT_PUBLIC_MODEL_BASE_URL` (see the models README). Inference stays local either way.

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

A single 7.8 s inference window takes ~9.5 s on that 4-core CPU. On a typical modern laptop with WebGPU, expect much faster than real time. On phones, expect several times slower than real time. Times are per model: models run one after another, so removing two instruments takes about twice as long (cached stems are reused); guitar + piano is a single run. Memory: the tab peaks at about 1.4 GB for a 3-minute song (measured in Chromium on the WASM backend; one model is loaded at a time; each extra stem adds a copy of the song's PCM). The app warns about long files and refuses tracks over 30 minutes; on iPhone/iPad, where Safari reloads a tab that goes over its memory limit, it warns above 6 minutes and refuses tracks over 12 minutes.

## Limitations

- Separation isn't perfect: faint cymbal wash, reverb tails or artefacts on percussive instruments can remain, especially in dense or lo-fi mixes. "Other" (guitars, keys, synths) is the hardest stem of the four specialists. Guitar is moderate and piano is the weakest stem (Demucs' 6-source model): expect bleed from other instruments and artefacts. Remove "Other" if you need everything that isn't drums, bass or vocals gone.
- Each model's first run downloads about 90 MB (60 MB for guitar + piano) (cached afterwards; per-model status and clearing in Settings). On iPhone, add unpick to the Home Screen (Share → Add to Home Screen) so the models stay saved with the app; the installed app has its own storage, so it downloads each model once more on first use there. See [docs/PWA.md](docs/PWA.md).
- Tempo detection fits one constant tempo (the beat tracker follows small drift, but songs that change tempo get an average). About 1 song in 5 gets the "other" tempo octave (e.g. 85 instead of 170 BPM); classical and swing jazz are the hardest, and the downbeat can be off by a beat when there are no chord changes to go on. Use ½×/2×, tap tempo, 3/4 / 4/4 and the downbeat buttons to correct it.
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
  lib/instrument-labels.ts  instrument names, overlap rule (other ⊇ guitar, piano), button labels, monitor names, export suffixes
  lib/dsp/             fft, stft (Demucs-exact), resample
  lib/audio/           decoder, metadata, validation, chunking, reconstruction, loudness, encoder, playback engine,
                       tempo (BPM/beat detection), metronome (click synthesis + scheduling helpers)
  lib/separation/      model config (5 models, 6 stems; multi-output guitar+piano)/loader, stem extractor (multi-stem overlap-add), ONNX segment runner, engine client
  lib/storage/         model cache (Cache Storage)
  workers/             separation.worker.ts, export.worker.ts, analysis.worker.ts (tempo)
public/models/         ONNX model parts + manifest (htdemucs-ft-{drums,bass,vocals,other}-v2, htdemucs-6s-v2)
scripts/model/         export / fp16 / reorder / validate / split / fixture tools
tests/unit, tests/e2e  vitest unit tests, Playwright real-model test
design-system/         UI/UX Pro Max design system (MASTER.md + project overrides)
```

## Credits

- [Demucs / HTDemucs](https://github.com/facebookresearch/demucs): Meta AI, MIT.
- [ONNX Runtime Web](https://onnxruntime.ai): Microsoft, MIT.
- [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) (MIT) with LAME (LGPL).
- UI: Next.js, Tailwind CSS, shadcn/ui, Lucide.
